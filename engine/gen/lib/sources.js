// Reading a curriculum document: a file the school put in 02_sources/, or a web
// page or PDF at a public web address.
//
// A web address is only ever one on the public internet. The engine runs
// inside the school's network, so an address that points back into it (the
// engine itself, the database, a router, a cloud's metadata service) is
// refused before anything is sent, and again after every redirect. The address
// a name resolves to is the address that gets contacted, so a name can't be
// switched to a private one between the check and the request.
'use strict';
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const kit = require('./kit.js');
const { Refused } = require('../step.js');
const { readDocx } = require('./docx.js');

const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 30000;
const MAX_REDIRECTS = 3;
const FILE_TYPES = ['.pdf', '.docx', '.html', '.htm', '.txt', '.md'];

// ── where an address points ────────────────────────────────────────────────
function v4ToInt(ip) { return ip.split('.').reduce((n, o) => n * 256 + Number(o), 0); }
const V4_BLOCKED = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]];
// An IPv6 address as eight 16-bit numbers, or null if it isn't one.
function v6Words(ip) {
  let a = String(ip).toLowerCase().split('%')[0];
  const v4 = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    if (net.isIP(v4[1]) !== 4) return null;
    const n = v4ToInt(v4[1]);
    a = `${a.slice(0, -v4[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = a.split('::');
  if (halves.length > 2) return null;
  const part = (h) => (h ? h.split(':') : []);
  const head = part(halves[0]); const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const words = [...head, ...Array(Math.max(fill, 0)).fill('0'), ...tail];
  if (words.length !== 8 || words.some(w => !/^[0-9a-f]{1,4}$/.test(w))) return null;
  return words.map(w => parseInt(w, 16));
}
const wordsToV4 = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');

// True for every address that isn't plainly on the public internet. IPv6 is an
// allowlist: global unicast (2000::/3) only, and never the ranges that carry an
// IPv4 address inside them (6to4, Teredo, NAT64), because the IPv4 inside could
// be private. An address written as IPv4 inside IPv6 is judged as that IPv4.
function isPrivate(ip) {
  const kind = net.isIP(String(ip || '').split('%')[0]);
  if (kind === 4) {
    const n = v4ToInt(ip);
    return V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4ToInt(base) / 2 ** (32 - bits)));
  }
  if (kind !== 6) return true;
  const w = v6Words(ip);
  if (!w) return true;
  const zeros = (from, to) => w.slice(from, to).every(x => x === 0);
  if (zeros(0, 5) && (w[5] === 0xffff || w[5] === 0)) return isPrivate(wordsToV4(w[6], w[7])); // ::ffff:a.b.c.d, ::a.b.c.d, ::, ::1
  if (zeros(0, 4) && w[4] === 0xffff && w[5] === 0) return isPrivate(wordsToV4(w[6], w[7])); // ::ffff:0:a.b.c.d
  if ((w[0] & 0xe000) !== 0x2000) return true; // not global unicast: fc00::/7, fe80::/10, fec0::/10, ff00::/8, 64:ff9b::/96…
  if (w[0] === 0x2002) return true; // 6to4
  if (w[0] === 0x2001 && w[1] === 0) return true; // Teredo
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // documentation only
  return false;
}

function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { throw new Refused(`"${raw}" is not a web address the engine can read.`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Refused(`Only http and https web addresses can be read, not ${u.protocol}`);
  }
  if (u.username || u.password) throw new Refused('A web address with a name or password in it is not read.');
  return u;
}

async function publicAddress(u, isBlocked = isPrivate) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let found;
  try { found = await dns.promises.lookup(host, { all: true, verbatim: true }); } catch (e) {
    throw new Refused(`The web address ${u.hostname} couldn't be found.`);
  }
  const inside = found.find(f => isBlocked(f.address));
  if (!found.length || inside) {
    throw new Refused(`The web address ${u.hostname} points inside a private network${inside ? ` (${inside.address})` : ''}, so it isn't read.`);
  }
  return found[0];
}

// One request to an address already checked, pinned to it.
function requestOnce(u, addr, msLeft) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const lookup = (h, o, cb) => (o && o.all ? cb(null, [addr]) : cb(null, addr.address, addr.family));
    const req = lib.request(u, { method: 'GET', lookup, headers: { 'user-agent': 'school-ai-starter-engine', accept: '*/*' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: new URL(res.headers.location, u).toString() });
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Refused(`${u.hostname} answered ${res.statusCode}: the page couldn't be read.`)); }
      if (Number(res.headers['content-length'] || 0) > MAX_BYTES) {
        res.destroy(); return reject(new Refused('That document is over 15 MB. Save the assessment pages as a smaller file in 02_sources/.'));
      }
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { res.destroy(); reject(new Refused('That document is over 15 MB. Save the assessment pages as a smaller file in 02_sources/.')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ body: Buffer.concat(chunks), type: String(res.headers['content-type'] || '') }));
      res.on('error', reject);
    });
    // A deadline for the whole answer, not an idle timer: a server that sends a
    // byte now and then would otherwise hold the engine for as long as it likes.
    const timer = setTimeout(() => req.destroy(new Refused(`${u.hostname} took longer than ${Math.round(msLeft / 1000) || 1} seconds to answer.`)), Math.max(msLeft, 1));
    const done = () => clearTimeout(timer);
    req.on('close', done);
    req.on('error', (e) => reject(e instanceof Refused ? e : new Refused(`${u.hostname} couldn't be reached: ${e.message}`)));
    req.end();
  });
}

// isBlocked is only ever changed by tests, to stand a local server in for a public one.
async function fetchUrl(raw, { isBlocked = isPrivate, timeoutMs = TIMEOUT_MS } = {}) {
  let u = checkUrl(raw);
  const deadline = Date.now() + timeoutMs;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const addr = await publicAddress(u, isBlocked);
    const left = deadline - Date.now();
    if (left <= 0) throw new Refused(`${raw} took longer than ${Math.round(timeoutMs / 1000) || 1} seconds to answer.`);
    const r = await requestOnce(u, addr, left);
    if (!r.redirect) return { ...r, url: u.toString() };
    u = checkUrl(r.redirect);
  }
  throw new Refused(`${raw} redirected more than ${MAX_REDIRECTS} times.`);
}

// ── a file in 02_sources/ ──────────────────────────────────────────────────
function sourceFile(from) {
  const raw = String(from || '').replace(/\\/g, '/');
  const clean = path.posix.normalize(raw);
  const why = `Only files in 02_sources/ (${FILE_TYPES.join(', ')}) are read. Put the document there first.`;
  if (raw.startsWith('/') || /^[a-z]:/i.test(raw) || !clean.startsWith('02_sources/') || clean.split('/').includes('..')
    || !FILE_TYPES.includes(path.extname(clean).toLowerCase())) throw new Refused(why);
  const root = fs.realpathSync(kit.abs('02_sources'));
  let real;
  try { real = fs.realpathSync(kit.abs(clean)); } catch (e) { throw new Refused(`${clean} isn't there. ${why}`); }
  if (!real.startsWith(root + path.sep)) throw new Refused(why);
  if (fs.statSync(real).size > MAX_BYTES) throw new Refused('That document is over 15 MB. Save the assessment pages as a smaller file in 02_sources/.');
  return { rel: clean, body: fs.readFileSync(real) };
}

// ── turning bytes into pages ───────────────────────────────────────────────
function htmlToText(html) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|nav|footer|noscript|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(p|div|br|li|tr|h[1-6]|section|article|table|ul|ol|dd|dt|header|main|blockquote|pre)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => entities[n.toLowerCase()] ?? m)
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function pdfPages(body) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = `${path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts')}/`;
  let doc; let task;
  try {
    task = pdfjs.getDocument({ data: new Uint8Array(body), isEvalSupported: false, disableFontFace: true,
      useSystemFonts: false, standardFontDataUrl: fonts, verbosity: 0 });
    doc = await task.promise;
  } catch (e) { if (task) await task.destroy(); throw new Refused(`That PDF couldn't be opened (${e.message}).`); }
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      const text = content.items.map(i => `${i.str || ''}${i.hasEOL ? '\n' : ' '}`).join('').replace(/[ \t]+/g, ' ').trim();
      pages.push({ n, text });
    }
  } finally { await task.destroy(); }
  if (pages.reduce((s, p) => s + p.text.replace(/\s/g, '').length, 0) < 20) {
    throw new Refused('This PDF has no readable text (it may be a scan). Use a PDF with selectable text, or the web page version.');
  }
  return pages;
}

// A web page or text file has no pages of its own. A long one is cut into
// page-sized parts at paragraph breaks, so the parts about assessment can be
// chosen like a PDF's pages; one with no text is refused, never sent on empty.
const PART = 8000;
function textPages(raw) {
  const text = String(raw || '').trim();
  if (text.replace(/\s/g, '').length < 20) {
    throw new Refused('This document has no readable text. If it is a web page that only shows its text once a browser has run it, save it from the browser as a PDF in 02_sources/ and load that.');
  }
  const out = [];
  let cur = '';
  for (const para of text.split(/\n\s*\n/)) {
    for (let i = 0; i < para.length; i += PART) {
      const piece = para.slice(i, i + PART);
      if (cur && cur.length + piece.length + 2 > PART) { out.push(cur); cur = ''; }
      cur = cur ? `${cur}\n\n${piece}` : piece;
    }
  }
  if (cur) out.push(cur);
  return out.map((t, i) => ({ n: i + 1, text: t }));
}

// Text in the encoding it was saved in: UTF-8, or UTF-16 (what Windows
// Notepad calls "Unicode"), told apart by the mark at the start of the file.
// A file with NUL characters left in it isn't text at all.
function decodeText(buf) {
  let text;
  if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString('utf16le');
  else if (buf[0] === 0xfe && buf[1] === 0xff) {
    const le = Buffer.from(buf.subarray(2));
    for (let i = 0; i + 1 < le.length; i += 2) { const b = le[i]; le[i] = le[i + 1]; le[i + 1] = b; }
    text = le.toString('utf16le');
  } else text = buf.toString('utf8').replace(/^﻿/, '');
  if (text.includes('\u0000')) {
    throw new Refused("This file isn't plain text. Save it as a PDF, a Word file or plain text, then add it again.");
  }
  return text;
}

// → { origin, kind: 'pdf'|'docx'|'html'|'text', paged, pages: [{ n, text }] }
// paged: the page numbers are the document's own (a PDF, or a Word file with
// page breaks). Otherwise the pages are parts the engine cut, and a citation
// says "part", never "p.". localOnly: only files in 02_sources/, never the web.
async function readSource(from, { localOnly = false } = {}) {
  const isUrl = /^[a-z][a-z0-9+.-]*:/i.test(String(from || '')) && !/^[a-z]:[\\/]/i.test(String(from || ''));
  let origin; let body; let type = ''; let name;
  if (isUrl && localOnly) throw new Refused('The library reads only files in 02_sources/. Save the document there first.');
  if (isUrl) {
    const r = await fetchUrl(from);
    origin = r.url; body = r.body; type = r.type.toLowerCase(); name = new URL(r.url).pathname;
  } else {
    const f = sourceFile(from);
    origin = f.rel; body = f.body; name = f.rel;
  }
  const ext = path.extname(name).toLowerCase();
  if (type.includes('application/pdf') || ext === '.pdf' || body.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { origin, kind: 'pdf', paged: true, pages: await pdfPages(body) };
  }
  if (ext === '.docx' || type.includes('wordprocessingml')) {
    const d = readDocx(body);
    return { origin, kind: 'docx', paged: d.paged, pages: d.pages };
  }
  const text = decodeText(body);
  if (type.includes('html') || ext === '.html' || ext === '.htm') {
    return { origin, kind: 'html', paged: false, pages: textPages(htmlToText(text)) };
  }
  return { origin, kind: 'text', paged: false, pages: textPages(text) };
}

// The pages the model reads: all of them if they fit, otherwise the ones that
// talk most about assessment, kept in the document's own order.
const ASSESSMENT_WORDS = /assessment|objective|criteri|strand|descriptor|achievement level|mark|grade boundar|standard|outcome/gi;
function selectPages(pages, budget = 120000) {
  const total = pages.reduce((s, p) => s + p.text.length, 0);
  if (total <= budget) return pages.slice();
  const scored = pages.map((p, i) => ({ p, i, score: (p.text.match(ASSESSMENT_WORDS) || []).length }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const keep = []; let used = 0;
  for (const s of scored) {
    if (used + s.p.text.length > budget) continue;
    keep.push(s); used += s.p.text.length;
  }
  return keep.sort((a, b) => a.i - b.i).map(s => s.p);
}

module.exports = { readSource, selectPages, textPages, decodeText, htmlToText, isPrivate, fetchUrl, FILE_TYPES, MAX_BYTES };

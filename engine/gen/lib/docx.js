// Reading a Word (.docx) file page by page, with nothing but Node's own zlib.
//
// A .docx is a zip holding XML. Only word/document.xml is read. Word records
// where pages break (when someone breaks a page, and where it last laid the
// pages out), so those breaks give real page numbers. A file with none comes
// back in page-sized parts instead, and says so (paged: false), so a citation
// never claims a page number the file doesn't have.
'use strict';
const zlib = require('zlib');
const { Refused } = require('../step.js');

const MAX_XML = 50 * 1024 * 1024;
const NOT_WORD = "That file isn't a Word file (.docx) the engine can read. Save it again from Word as .docx, or as a PDF.";

// The bytes of one file inside a zip, or null if the zip doesn't hold it.
function zipEntry(buf, wanted) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Refused(NOT_WORD);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Refused(NOT_WORD);
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  for (let k = 0; k < count; k++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw new Refused(NOT_WORD);
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const full = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const skip = nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    if (name === wanted) {
      if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Refused(NOT_WORD);
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      if (start + size > buf.length) throw new Refused(NOT_WORD);
      const data = buf.subarray(start, start + size);
      if (method === 0) {
        if (size > MAX_XML) throw new Refused('That Word file is too large to read.');
        return data;
      }
      if (method !== 8) throw new Refused(NOT_WORD);
      if (full > MAX_XML) throw new Refused('That Word file is too large to read.');
      try { return zlib.inflateRawSync(data, { maxOutputLength: MAX_XML }); } catch (e) {
        if (e.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError) throw new Refused('That Word file is too large to read.');
        throw new Refused(NOT_WORD);
      }
    }
    at += 46 + skip;
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// A character reference that isn't a real, printable character is dropped.
const char = (code) => (code >= 32 || code === 9 || code === 10) && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
  ? String.fromCodePoint(code) : '';
const decode = (s) => s
  .replace(/&#(\d+);/g, (m, n) => char(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (m, n) => char(parseInt(n, 16)))
  .replace(/&(amp|lt|gt|quot|apos);/g, (m, n) => ENTITIES[n]);

// → { pages: [{ n, text }], paged }
function readDocx(buf) {
  const xml = zipEntry(buf, 'word/document.xml');
  if (!xml) throw new Refused(NOT_WORD);
  const doc = xml.toString('utf8');
  const TOKENS = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<w:lastRenderedPageBreak\/>|<w:cr\s*\/>|<\/w:p>/g;
  // Page numbers are real only where Word laid the pages out and recorded
  // where each began (lastRenderedPageBreak). An explicit page break always
  // starts a page, even after a page with only a picture on it; Word's own
  // record of the same break, right after it, is not a second page.
  const pages = [];
  let n = 1;
  let cur = '';
  let afterBreak = false;
  let laidOut = 0;
  const turn = () => { pages.push({ n, text: cur }); n++; cur = ''; };
  for (const m of doc.matchAll(TOKENS)) {
    const tag = m[0];
    if (m[1] !== undefined) { cur += decode(m[1]); if (m[1]) afterBreak = false; } else if (tag === '<w:tab/>') cur += '\t';
    else if (tag === '</w:p>' || tag.startsWith('<w:cr')) cur += '\n';
    else if (tag.startsWith('<w:br')) {
      if (/w:type="page"/.test(tag)) { turn(); afterBreak = true; } else cur += '\n';
    } else { // lastRenderedPageBreak
      laidOut++;
      if (!(afterBreak && !cur.trim())) turn();
      afterBreak = false;
    }
  }
  pages.push({ n, text: cur });
  const clean = (t) => t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const all = pages.map(p => clean(p.text)).filter(Boolean).join('\n\n');
  if (all.replace(/\s/g, '').length < 20) throw new Refused('This Word file has no readable text.');
  if (!laidOut) {
    const { textPages } = require('./sources.js');
    return { pages: textPages(all), paged: false };
  }
  return { pages: pages.map(p => ({ n: p.n, text: clean(p.text) })).filter(p => p.text), paged: true };
}

module.exports = { readDocx };

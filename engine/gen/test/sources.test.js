// Reading a curriculum document: files in 02_sources/, PDFs page by page, and web
// addresses that can't reach inside the school's network.
//   node --test test/sources.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-sources-'));
fs.mkdirSync(path.join(TMP, '02_sources'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'engine'), { recursive: true });
fs.writeFileSync(path.join(TMP, 'engine', '.env'), 'SECRET=never-read\n');
for (const f of ['sample_guide.pdf', 'scanned.pdf', 'sample_notes.docx']) {
  fs.copyFileSync(path.join(__dirname, 'fixtures', f), path.join(TMP, '02_sources', f));
}
fs.writeFileSync(path.join(TMP, '02_sources', 'our_framework.md'),
  '# Our framework\n\n## Objectives\n- K Knowing: K.1 describe ideas\n- I Investigating: I.1 plan a fair test\n');
process.env.KIT_DIR = TMP;
const { readSource, selectPages, isPrivate, fetchUrl, MAX_BYTES } = require('../lib/sources.js');
const PRIVATE = /private network/;

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('readSource reads a text file in 02_sources', async () => {
  const r = await readSource('02_sources/our_framework.md');
  assert.equal(r.kind, 'text');
  assert.equal(r.pages.length, 1);
  assert.match(r.pages[0].text, /I\.1 plan a fair test/);
  assert.equal(r.origin, '02_sources/our_framework.md');
});

test('readSource reads a PDF page by page', async () => {
  const r = await readSource('02_sources/sample_guide.pdf');
  assert.equal(r.kind, 'pdf');
  assert.deepEqual(r.pages.map(p => p.n), [1, 2, 3]);
  assert.match(r.pages[1].text, /Assessment objectives/);
});

test('every source says whether it has real page numbers', async () => {
  assert.equal((await readSource('02_sources/sample_guide.pdf')).paged, true);
  assert.equal((await readSource('02_sources/our_framework.md')).paged, false);
});

test('readSource reads a Word file in 02_sources', async () => {
  const r = await readSource('02_sources/sample_notes.docx');
  assert.equal(r.kind, 'docx');
  assert.equal(r.paged, true);
  assert.match(r.pages[1].text, /balanced forces cancel out/);
});

test('localOnly refuses web addresses', async () => {
  await assert.rejects(readSource('https://example.org/x.pdf', { localOnly: true }), /only files in 02_sources/i);
});

test('readSource says a scanned PDF has no readable text', async () => {
  await assert.rejects(readSource('02_sources/scanned.pdf'), /no readable text/);
});

test('a text file saved as UTF-16 (Notepad "Unicode") is read', async () => {
  const text = '# Notes\n\nBalanced forces cancel out on a river ferry.\n';
  fs.writeFileSync(path.join(TMP, '02_sources', 'utf16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  const r = await readSource('02_sources/utf16.txt');
  assert.match(r.pages[0].text, /Balanced forces cancel out/);
  assert.doesNotMatch(r.pages[0].text, /\u0000/);
});

test("a file that isn't text, saved as .txt, is refused plainly", async () => {
  const junk = Buffer.alloc(400);
  for (let i = 0; i < junk.length; i++) junk[i] = i % 7 === 0 ? 0 : 65 + (i % 26);
  fs.writeFileSync(path.join(TMP, '02_sources', 'binary.txt'), junk);
  await assert.rejects(readSource('02_sources/binary.txt'), /isn't plain text/);
});

test('readSource refuses a file outside 02_sources', async () => {
  for (const from of ['../engine/.env', '02_sources/../engine/.env', 'engine/.env', '/etc/passwd', '02_sources/x.exe']) {
    await assert.rejects(readSource(from), /02_sources/, from);
  }
});

test('readSource refuses private and redirected addresses', async () => {
  let hits = 0;
  const server = http.createServer((req, res) => { hits++; res.end('secret'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    for (const url of [`http://localhost:${port}/`, `http://127.0.0.1:${port}/`, 'http://169.254.169.254/latest/',
      'http://10.0.0.5/', 'http://192.168.1.1/', 'http://100.64.0.1/', 'http://0.0.0.0/', 'http://[::1]/',
      `http://[::ffff:127.0.0.1]:${port}/`, `http://[0:0:0:0:0:ffff:7f00:1]:${port}/`, 'http://[::ffff:a9fe:a9fe]/',
      'http://[64:ff9b::a00:5]/', 'http://[fec0::1]/']) {
      await assert.rejects(readSource(url), PRIVATE, url);
    }
    for (const url of ['ftp://example.org/', 'file:///etc/passwd']) {
      await assert.rejects(readSource(url), /Only http and https/, url);
    }
    assert.equal(hits, 0);
  } finally { server.close(); }
});

test('isPrivate knows every way to write a private address', () => {
  for (const ip of ['127.0.0.1', '0.0.0.0', '::', '::1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::ffff:a9fe:a9fe',
    '::ffff:a00:5', '::7f00:1', '::ffff:0:a00:5', '64:ff9b::a00:5', '64:ff9b:1::1', '2002:a00:5::1',
    '2001:0:4136:e378::1', 'fec0::1', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', 'not an address']) {
    assert.equal(isPrivate(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '2a00:1450:4001::1']) {
    assert.equal(isPrivate(ip), false, ip);
  }
});

// A public page that redirects inside the network. The first server stands in
// for the public page (the test lets 127.0.0.1 through for it alone); the
// redirect it sends is checked with the real rule.
test('a redirect into a private network is refused before it is followed', async () => {
  let inside = 0;
  const secret = http.createServer((req, res) => { inside++; res.end('secret'); });
  await new Promise(r => secret.listen(0, '127.0.0.1', r));
  const page = http.createServer((req, res) => {
    res.writeHead(302, { location: `http://[::ffff:7f00:1]:${secret.address().port}/` }); res.end();
  });
  await new Promise(r => page.listen(0, '127.0.0.1', r));
  const only127 = (ip) => ip !== '127.0.0.1' && isPrivate(ip);
  try {
    await assert.rejects(fetchUrl(`http://127.0.0.1:${page.address().port}/`, { isBlocked: only127 }), PRIVATE);
    assert.equal(inside, 0);
  } finally { secret.close(); page.close(); }
});

test('a page that answers slowly stops at the deadline, however it trickles', async () => {
  const slow = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    const t = setInterval(() => res.write('a'), 50);
    req.on('close', () => clearInterval(t));
  });
  await new Promise(r => slow.listen(0, '127.0.0.1', r));
  const started = Date.now();
  try {
    await assert.rejects(fetchUrl(`http://127.0.0.1:${slow.address().port}/`, { isBlocked: () => false, timeoutMs: 400 }), /longer than/);
    assert.ok(Date.now() - started < 3000);
  } finally { slow.closeAllConnections(); slow.close(); }
});

test('a page with no readable text is refused, not sent on empty', async () => {
  fs.writeFileSync(path.join(TMP, '02_sources', 'app.html'), '<html><head><title>x</title></head><body><div id="root"></div><script>render()</script></body></html>');
  await assert.rejects(readSource('02_sources/app.html'), /no readable text/);
  fs.writeFileSync(path.join(TMP, '02_sources', 'empty.md'), '\n\n');
  await assert.rejects(readSource('02_sources/empty.md'), /no readable text/);
});

test('a long text file is read in page-sized parts, so the assessment parts can be chosen', async () => {
  const para = (w) => `${w} ${'lorem ipsum '.repeat(60)}\n\n`;
  const text = Array.from({ length: 300 }, (_, i) => para(i === 150 ? 'Assessment criteria and strands.' : 'Background.')).join('');
  fs.writeFileSync(path.join(TMP, '02_sources', 'long.txt'), text);
  const r = await readSource('02_sources/long.txt');
  assert.ok(r.pages.length > 1);
  assert.ok(r.pages.every(p => p.text.length <= 8000));
  const chosen = selectPages(r.pages, 20000);
  assert.ok(chosen.length > 0);
  assert.ok(chosen.some(p => /Assessment criteria/.test(p.text)));
});

test('readSource refuses a file over 15 MB', async () => {
  assert.equal(MAX_BYTES, 15 * 1024 * 1024);
  fs.writeFileSync(path.join(TMP, '02_sources', 'huge.txt'), Buffer.alloc(16 * 1024 * 1024, 'a'));
  await assert.rejects(readSource('02_sources/huge.txt'), /15 MB/);
});

test('selectPages keeps the assessment pages in order', () => {
  const filler = 'x'.repeat(900);
  const pages = [
    { n: 1, text: `Welcome. ${filler}` },
    { n: 2, text: `Assessment criteria and strands. ${filler}` },
    { n: 3, text: `History of the school. ${filler}` },
    { n: 4, text: `Each strand has an objective and a mark scale. ${filler}` },
  ];
  assert.equal(selectPages(pages, 1e6).length, 4);
  assert.deepEqual(selectPages(pages, 2000).map(p => p.n), [2, 4]);
});

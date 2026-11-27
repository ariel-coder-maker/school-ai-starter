// Reading Word files page by page, and refusing files that aren't Word files.
//   node --test test/docx.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Document, Packer, Paragraph } = require('docx');
const { readDocx } = require('../lib/docx.js');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample_notes.docx'));

// A minimal zip, enough to build broken Word files. CRCs are left at 0: the
// reader doesn't check them.
function zip(entries) {
  const locals = []; const central = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const data = e.method === 8 ? zlib.deflateRawSync(e.data) : e.data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(e.method || 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE((e.claim ?? e.data.length) >>> 0, 22); local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(e.method || 0, 10);
    cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE((e.claim ?? e.data.length) >>> 0, 24); cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    locals.push(local, name, data); central.push(cd, name);
    offset += 30 + name.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}

test('reads a Word file page by page', () => {
  const r = readDocx(FIXTURE);
  assert.equal(r.paged, true);
  assert.deepEqual(r.pages.map(p => p.n), [1, 2, 3]);
  assert.match(r.pages[1].text, /balanced forces cancel out/);
  assert.match(r.pages[0].text, /^Pushes and pulls/);
});

test('a Word file without page breaks comes back in parts', async () => {
  const words = 'Forces change how objects move. '.repeat(640);
  const buf = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph(words)] }] }));
  const r = readDocx(buf);
  assert.equal(r.paged, false);
  assert.ok(r.pages.length > 1, `${r.pages.length} pages`);
  assert.ok(r.pages.every(p => p.text.length <= 8000));
});

test("a Word file that isn't one is refused", () => {
  const notWord = [
    Buffer.from('this is not a zip file at all, just some words'),
    zip([{ name: 'readme.txt', data: Buffer.from('hello') }]),
    Buffer.alloc(0),
  ];
  for (const buf of notWord) assert.throws(() => readDocx(buf), /isn't a Word file/);
});

test('a Word file that inflates past the limit is refused', () => {
  const bomb = zip([{ name: 'word/document.xml', data: Buffer.alloc(60e6, 32), method: 8 }]);
  assert.ok(bomb.length < 1e6, `the test zip is ${bomb.length} bytes`);
  assert.throws(() => readDocx(bomb), /too large/);
  // A zip that claims to be small: the inflate itself must stop at the limit.
  const liar = zip([{ name: 'word/document.xml', data: Buffer.alloc(60e6, 32), method: 8, claim: 1000 }]);
  assert.throws(() => readDocx(liar), /too large/);
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docXml = (body) => zip([{ name: 'word/document.xml', data: Buffer.from(`<w:document ${W}><w:body>${body}</w:body></w:document>`), method: 8 }]);
const p = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const brk = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const rendered = (text) => `<w:p><w:r><w:lastRenderedPageBreak/><w:t>${text}</w:t></w:r></w:p>`;

test('a blank or picture-only page still counts', () => {
  // A cover with only a picture, then two pages of text, as Word saves them.
  const r = readDocx(docXml(`<w:p><w:r><w:drawing/></w:r></w:p>${brk}${rendered('Chapter one about forces and motion.')}${brk}${rendered('Chapter two about friction and ramps.')}`));
  assert.equal(r.paged, true);
  assert.deepEqual(r.pages.map(x => [x.n, x.text.slice(0, 11)]), [[2, 'Chapter one'], [3, 'Chapter two']]);
});

test('a Word file whose pages Word never laid out comes back in parts', () => {
  // Explicit breaks only: each break starts a page, but a long stretch between
  // breaks may fill several, so the numbers can't be trusted as pages.
  const r = readDocx(docXml(`${p('First stretch of text about forces.')}${brk}${p('Second stretch of text about friction.')}`));
  assert.equal(r.paged, false);
});

test('odd characters in a Word file are dropped, never an error', () => {
  const r = readDocx(docXml(p('Forces &#0;and &#99999999;motion &#x1F600; are measured in newtons.')));
  assert.doesNotMatch(r.pages[0].text, /\u0000/);
  assert.match(r.pages[0].text, /Forces and motion/);
});

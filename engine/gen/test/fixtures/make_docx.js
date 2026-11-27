// Makes sample_notes.docx, the Word fixture the library tests read. Everything
// in it is invented for the School AI Starter.
//   node test/fixtures/make_docx.js
//
// It is the smallest Word file that Word opens: the document and the two
// files that describe it, and nothing else. (A file made by a Word library
// carries a theme that names a font for every writing system in the world;
// the fixture doesn't need one.)
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PAGES = [
  ['Pushes and pulls', 'A force is a push or a pull. Forces can start an object moving, stop it, or change its direction. We measure forces in newtons with a spring balance.'],
  ['Balanced forces', 'When two forces are the same size and act in opposite directions, the balanced forces cancel out. An object with balanced forces stays still, or keeps moving at a steady speed in a straight line.'],
  ['Friction', 'Friction is a force between two surfaces that are sliding, or trying to slide, past each other. Rough surfaces make more friction than smooth ones.'],
];

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
// Each page after the first starts the way Word saves it: an explicit break,
// then Word's record of where it laid the new page out.
const para = (text, bold, laidOut) => `<w:p><w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${laidOut ? '<w:lastRenderedPageBreak/>' : ''}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const body = PAGES.map(([title, text], i) => para(title, true, i > 0) + para(text)).join(pageBreak);

const FILES = {
  '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '</Types>',
  '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>',
  'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`,
};

// A zip with deflated entries and real CRCs, so Word and any zip tool accept it.
function zip(files) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const data = zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const crc = zlib.crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data); central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  const n = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}

const out = path.join(__dirname, 'sample_notes.docx');
fs.writeFileSync(out, zip(FILES));
console.log(`${out}: ${fs.statSync(out).size} bytes`);

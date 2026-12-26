import assert from 'node:assert/strict';
import JSZip from 'jszip';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:/tmp/unused-ourss-epub-test.db';
process.env.JWT_SECRET = 'test-only-secret-that-is-at-least-32-characters';

const { buildEpubBuffer } = await import('../dist/services/epubExportService.js');

const buffer = await buildEpubBuffer({
  title: 'Reading Digest <Test>',
  author: 'ourss',
  publisher: 'ourss',
  description: 'A test digest & summary',
  chapters: [
    {
      title: 'Technology (1 article)',
      data: '<h1>Technology</h1><p>First line<br>Second line &nbsp; done.</p><hr>',
    },
  ],
});

assert.ok(Buffer.isBuffer(buffer) && buffer.length > 200, 'produces non-empty EPUB buffer');
assert.equal(buffer.subarray(0, 4).toString('binary'), 'PK\x03\x04');
assert.ok(buffer.includes(Buffer.from('mimetypeapplication/epub+zip')), 'mimetype stored uncompressed at start');

const zip = await JSZip.loadAsync(buffer);
assert.equal(await zip.file('mimetype')?.async('string'), 'application/epub+zip');

const container = await zip.file('META-INF/container.xml')?.async('string');
assert.ok(container?.includes('OEBPS/content.opf'));

const opf = await zip.file('OEBPS/content.opf')?.async('string');
assert.ok(opf?.includes('Reading Digest &lt;Test&gt;'), 'title XML-escaped');
assert.ok(opf?.includes('A test digest &amp; summary'), 'description XML-escaped');
assert.ok(opf?.includes('chapter-1.xhtml'));

const chapter = await zip.file('OEBPS/chapter-1.xhtml')?.async('string');
assert.ok(chapter?.includes('<br />'), 'void <br> converted to XHTML');
assert.ok(chapter?.includes('<hr />'), 'void <hr> converted to XHTML');
assert.ok(chapter?.includes('&#160;'), '&nbsp; converted to numeric entity');
assert.ok(!chapter?.includes('&nbsp;'), 'no bare HTML &nbsp; entity');

const nav = await zip.file('OEBPS/nav.xhtml')?.async('string');
assert.ok(nav?.includes('Technology (1 article)'));

const ncx = await zip.file('OEBPS/toc.ncx')?.async('string');
assert.ok(ncx?.includes('Technology (1 article)'));

console.log('PASS epub-export: valid EPUB3+NCX container, uncompressed mimetype, XML escaping, XHTML void tags');

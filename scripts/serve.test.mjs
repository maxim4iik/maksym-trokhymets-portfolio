import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import {
  createRequestHandler,
  isWithinRoot,
  parseRequestPathname,
  resolvePath,
  types
} from './serve.mjs';

function createMockResponse() {
  const res = new PassThrough();
  const chunks = [];
  const headers = new Map();
  let statusCode = null;
  let headersSent = false;
  let writeHeadCalls = 0;

  res.on('data', (chunk) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });

  const done = new Promise((resolveDone) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolveDone();
    };
    res.once('finish', finish);
    res.once('close', finish);
  });

  Object.defineProperty(res, 'headersSent', {
    get() {
      return headersSent;
    }
  });

  res.writeHead = (code, headerObj = {}) => {
    if (headersSent) {
      const err = new Error('Cannot set headers after they are sent to the client');
      err.code = 'ERR_HTTP_HEADERS_SENT';
      throw err;
    }
    writeHeadCalls += 1;
    statusCode = code;
    headersSent = true;
    for (const [key, value] of Object.entries(headerObj)) {
      headers.set(key.toLowerCase(), value);
    }
    return res;
  };

  return {
    res,
    done,
    get statusCode() {
      return statusCode;
    },
    get headersSent() {
      return headersSent;
    },
    get writeHeadCalls() {
      return writeHeadCalls;
    },
    header(name) {
      return headers.get(name.toLowerCase());
    },
    bodyBuffer() {
      return Buffer.concat(chunks);
    },
    bodyText() {
      return Buffer.concat(chunks).toString('utf8');
    }
  };
}

async function dispatch(handler, { method = 'GET', url = '/' } = {}) {
  const mock = createMockResponse();
  handler({ method, url }, mock.res);
  await mock.done;
  return mock;
}

describe('scripts/serve.mjs', () => {
  let tempBase;
  let siteRoot;
  let siblingRoot;
  let handler;

  before(() => {
    tempBase = mkdtempSync(join(tmpdir(), 'portfolio-serve-test-'));
    siteRoot = join(tempBase, 'site');
    siblingRoot = join(tempBase, 'site-secret');

    mkdirSync(join(siteRoot, 'sub'), { recursive: true });
    mkdirSync(join(siteRoot, 'files'), { recursive: true });
    mkdirSync(join(siteRoot, 'images'), { recursive: true });
    mkdirSync(join(siteRoot, 'empty-dir'), { recursive: true });
    mkdirSync(join(siteRoot, 'dir-index', 'index.html'), { recursive: true });
    mkdirSync(join(siteRoot, 'clean-dir.html'), { recursive: true });
    mkdirSync(siblingRoot, { recursive: true });

    writeFileSync(join(siteRoot, 'index.html'), '<h1>Home</h1>\n');
    writeFileSync(join(siteRoot, 'about.html'), '<h1>About</h1>\n');
    writeFileSync(join(siteRoot, 'sub', 'index.html'), '<h1>Sub</h1>\n');
    writeFileSync(join(siteRoot, 'files', 'sample.pdf'), '%PDF-1.4\n');
    writeFileSync(
      join(siteRoot, 'files', 'contact.vcf'),
      'BEGIN:VCARD\nVERSION:3.0\nFN:Example Person\nEND:VCARD\n'
    );
    writeFileSync(join(siteRoot, 'images', 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    writeFileSync(join(siteRoot, 'images', 'banner.JPG'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    writeFileSync(join(siteRoot, 'images', 'alt.jpeg'), Buffer.from([0xff, 0xd8, 0xff, 0xe1]));
    writeFileSync(join(siteRoot, 'files', 'archive.bin'), Buffer.from([0x00, 0x01, 0x02]));
    writeFileSync(join(siteRoot, '..notes.txt'), 'in-root dot-dot filename\n');
    writeFileSync(join(siblingRoot, 'secret.txt'), 'TOP-SECRET-SIBLING\n');

    symlinkSync(join(siblingRoot, 'secret.txt'), join(siteRoot, 'escape-link.txt'));

    handler = createRequestHandler({ root: siteRoot });
  });

  after(() => {
    if (tempBase) {
      rmSync(tempBase, { recursive: true, force: true });
    }
  });

  describe('parseRequestPathname', () => {
    it('parses valid origin-form, protocol-relative, and absolute HTTP URLs', () => {
      assert.equal(parseRequestPathname(undefined), '/');
      assert.equal(parseRequestPathname(''), '/');
      assert.equal(parseRequestPathname('/'), '/');
      assert.equal(parseRequestPathname('/files/contact.vcf?v=1#top'), '/files/contact.vcf');
      assert.equal(parseRequestPathname('/../site-secret/secret.txt'), '/../site-secret/secret.txt');
      assert.equal(parseRequestPathname('//sub/'), '//sub/');
      assert.equal(parseRequestPathname('http://dev.example/sub/?v=1'), '/sub/');
      assert.equal(parseRequestPathname('https://dev.example/about'), '/about');
    });

    it('returns null for malformed percent-encodings, NUL bytes, and invalid URLs', () => {
      const invalidInputs = [
        '/%',
        '/%2',
        '/%ZZ',
        '/%E0%A4%A',
        '/index.html%00.png',
        '/%00',
        'http://[::1',
        '../site-secret/secret.txt',
        'mailto:user@dev.example',
        '/_vercel/insights/script.js%'
      ];

      for (const input of invalidInputs) {
        assert.equal(parseRequestPathname(input), null, `expected null for ${input}`);
      }
    });
  });

  describe('isWithinRoot', () => {
    it('enforces a strict path.sep boundary and blocks sibling-prefix directories', () => {
      assert.equal(isWithinRoot(siteRoot, siteRoot), true);
      assert.equal(isWithinRoot(join(siteRoot, 'index.html'), siteRoot), true);
      assert.equal(isWithinRoot(join(siteRoot, '..notes.txt'), siteRoot), true);
      assert.equal(isWithinRoot(siblingRoot, siteRoot), false);
      assert.equal(isWithinRoot(join(siblingRoot, 'secret.txt'), siteRoot), false);
      assert.equal(isWithinRoot(tempBase, siteRoot), false);
      assert.equal(isWithinRoot('/any-path', '/'), true);
    });
  });

  describe('malformed URLs return HTTP 400', () => {
    it('returns 400 Bad request without throwing for malformed URL encodings and bad URLs', async () => {
      const badUrls = [
        '/%',
        '/%2',
        '/%ZZ',
        '/%E0%A4%A',
        '/index.html%00.png',
        '/%00',
        'http://[::1',
        '../site-secret/secret.txt',
        '/_vercel/insights/script.js%'
      ];

      for (const url of badUrls) {
        const res = await dispatch(handler, { url });
        assert.equal(res.statusCode, 400, `expected 400 for ${url}`);
        assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
        assert.equal(res.bodyText(), 'Bad request');
      }
    });

    it('returns 400 with empty body for HEAD on a malformed URL', async () => {
      const res = await dispatch(handler, { method: 'HEAD', url: '/%' });
      assert.equal(res.statusCode, 400);
      assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
      assert.equal(res.bodyText(), '');
    });
  });

  describe('sibling-prefix and path traversal containment', () => {
    it('blocks direct, encoded, backslash, protocol-relative, absolute-URL, and symlink escapes with 404', async () => {
      const traversalUrls = [
        '/../site-secret/secret.txt',
        '/%2e%2e/site-secret/secret.txt',
        '/%2e%2e%2fsite-secret/secret.txt',
        '/%2e%2e%5csite-secret%5csecret.txt',
        '/sub/../../site-secret/secret.txt',
        '//../site-secret/secret.txt',
        'http://dev.example/%2e%2e%2fsite-secret/secret.txt',
        '/escape-link.txt'
      ];

      for (const url of traversalUrls) {
        const res = await dispatch(handler, { url });
        assert.equal(res.statusCode, 404, `expected 404 for ${url}`);
        assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
        assert.equal(res.bodyText(), 'Not found');
        assert.doesNotMatch(res.bodyText(), /TOP-SECRET-SIBLING/);
      }
    });

    it('allows valid in-root filenames starting with double dots', async () => {
      const res = await dispatch(handler, { url: '/..notes.txt' });
      assert.equal(res.statusCode, 200);
      assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
      assert.equal(res.bodyText(), 'in-root dot-dot filename\n');
    });

    it('rejects null-byte or non-string pathnames passed directly to resolvePath', () => {
      assert.equal(resolvePath('/index.html\0.png', siteRoot), null);
      assert.equal(resolvePath('', siteRoot), null);
      assert.equal(resolvePath('../site-secret/secret.txt', siteRoot), null);
    });
  });

  describe('directory requests, clean URLs, and stat.isFile() guards', () => {
    it('serves directory index.html and clean .html routes', async () => {
      const rootRes = await dispatch(handler, { url: '/' });
      assert.equal(rootRes.statusCode, 200);
      assert.equal(rootRes.header('content-type'), 'text/html; charset=utf-8');
      assert.equal(rootRes.bodyText(), '<h1>Home</h1>\n');

      for (const url of ['/sub', '/sub/', '//sub/']) {
        const subRes = await dispatch(handler, { url });
        assert.equal(subRes.statusCode, 200, `expected 200 for ${url}`);
        assert.equal(subRes.header('content-type'), 'text/html; charset=utf-8');
        assert.equal(subRes.bodyText(), '<h1>Sub</h1>\n');
      }

      const aboutRes = await dispatch(handler, { url: '/about' });
      assert.equal(aboutRes.statusCode, 200);
      assert.equal(aboutRes.header('content-type'), 'text/html; charset=utf-8');
      assert.equal(aboutRes.bodyText(), '<h1>About</h1>\n');
    });

    it('returns 404 without crashing for directories without index files, directory-named html targets, and ENOTDIR paths', async () => {
      const notFoundUrls = [
        '/about/',
        '/empty-dir',
        '/empty-dir/',
        '/dir-index',
        '/dir-index/',
        '/dir-index/index.html',
        '/clean-dir',
        '/clean-dir.html',
        '/index.html/extra'
      ];

      for (const url of notFoundUrls) {
        const res = await dispatch(handler, { url });
        assert.equal(res.statusCode, 404, `expected 404 for ${url}`);
        assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
        assert.equal(res.bodyText(), 'Not found');
      }
    });
  });

  describe('MIME types, HEAD requests, and Vercel telemetry stubs', () => {
    it('registers frozen MIME types for .pdf, .vcf, .jpg, and .jpeg', () => {
      assert.equal(Object.isFrozen(types), true);
      assert.equal(types['.pdf'], 'application/pdf');
      assert.equal(types['.vcf'], 'text/vcard; charset=utf-8');
      assert.equal(types['.jpg'], 'image/jpeg');
      assert.equal(types['.jpeg'], 'image/jpeg');
    });

    it('serves expected Content-Type headers including case-insensitive extensions and fallback', async () => {
      const cases = [
        ['/files/sample.pdf', 'application/pdf', '%PDF-1.4\n'],
        ['/files/contact.vcf?v=1', 'text/vcard; charset=utf-8', 'BEGIN:VCARD\nVERSION:3.0\nFN:Example Person\nEND:VCARD\n'],
        ['/images/photo.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
        ['/images/banner.JPG', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])],
        ['/images/alt.jpeg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe1])],
        ['/files/archive.bin', 'application/octet-stream', Buffer.from([0x00, 0x01, 0x02])]
      ];

      for (const [url, expectedType, expectedBody] of cases) {
        const res = await dispatch(handler, { url });
        assert.equal(res.statusCode, 200, `expected 200 for ${url}`);
        assert.equal(res.header('content-type'), expectedType, `wrong Content-Type for ${url}`);
        if (Buffer.isBuffer(expectedBody)) {
          assert.deepEqual(res.bodyBuffer(), expectedBody);
        } else {
          assert.equal(res.bodyText(), expectedBody);
        }
      }
    });

    it('returns headers with empty body on HEAD requests', async () => {
      const res = await dispatch(handler, { method: 'HEAD', url: '/files/sample.pdf' });
      assert.equal(res.statusCode, 200);
      assert.equal(res.header('content-type'), 'application/pdf');
      assert.equal(res.bodyBuffer().length, 0);
    });

    it('serves local Vercel telemetry stubs with no-store Cache-Control', async () => {
      for (const url of [
        '/_vercel/insights/script.js',
        '/_vercel/speed-insights/script.js?v=1'
      ]) {
        const res = await dispatch(handler, { url });
        assert.equal(res.statusCode, 200);
        assert.equal(res.header('cache-control'), 'no-store');
        assert.equal(res.header('content-type'), 'text/javascript; charset=utf-8');
        assert.match(res.bodyText(), /Local Vercel telemetry stub/);
      }
    });
  });

  describe('read-stream error handling and cleanup', () => {
    it('returns 500 when the read stream fails before opening (e.g. EACCES)', async () => {
      const errorHandler = createRequestHandler({
        root: siteRoot,
        createReadStream() {
          const stream = new Readable({ read() {} });
          process.nextTick(() => {
            const err = Object.assign(new Error('permission denied'), { code: 'EACCES' });
            stream.emit('error', err);
          });
          return stream;
        }
      });

      const res = await dispatch(errorHandler, { url: '/index.html' });
      assert.equal(res.statusCode, 500);
      assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
      assert.equal(res.bodyText(), 'Internal server error');
    });

    it('returns 404 when the read stream emits pre-open ENOENT (TOCTOU race)', async () => {
      const missingHandler = createRequestHandler({
        root: siteRoot,
        createReadStream() {
          const stream = new Readable({ read() {} });
          process.nextTick(() => {
            const err = Object.assign(new Error('no such file'), { code: 'ENOENT' });
            stream.emit('error', err);
          });
          return stream;
        }
      });

      const res = await dispatch(missingHandler, { url: '/index.html' });
      assert.equal(res.statusCode, 404);
      assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
      assert.equal(res.bodyText(), 'Not found');
    });

    it('destroys the response cleanly on a post-open mid-stream error without ERR_HTTP_HEADERS_SENT', async () => {
      const midStreamHandler = createRequestHandler({
        root: siteRoot,
        createReadStream() {
          const stream = new Readable({ read() {} });
          process.nextTick(() => {
            stream.emit('open', 42);
            stream.push('partial-data');
            process.nextTick(() => {
              stream.emit('error', Object.assign(new Error('read failed'), { code: 'EIO' }));
            });
          });
          return stream;
        }
      });

      const mock = await dispatch(midStreamHandler, { url: '/index.html' });
      assert.equal(mock.statusCode, 200);
      assert.equal(mock.writeHeadCalls, 1);
      assert.equal(mock.res.destroyed, true);
      assert.equal(mock.bodyText(), 'partial-data');
    });

    it('destroys the underlying read stream when the client disconnects early', async () => {
      let createdStream;
      const slowHandler = createRequestHandler({
        root: siteRoot,
        createReadStream() {
          createdStream = new Readable({ read() {} });
          process.nextTick(() => {
            createdStream.emit('open', 99);
          });
          return createdStream;
        }
      });

      const mock = createMockResponse();
      slowHandler({ method: 'GET', url: '/index.html' }, mock.res);

      await new Promise((resolveTick) => setImmediate(resolveTick));
      assert.equal(mock.statusCode, 200);
      assert.equal(createdStream.destroyed, false);

      mock.res.destroy();
      await mock.done;
      assert.equal(createdStream.destroyed, true);
    });

    it('returns 500 via real fs.createReadStream for an unreadable file', async (t) => {
      if (process.getuid?.() === 0) {
        t.skip('chmod 0o000 does not block root user');
        return;
      }

      const unreadablePath = join(siteRoot, 'unreadable.txt');
      writeFileSync(unreadablePath, 'cannot read me\n');
      chmodSync(unreadablePath, 0o000);

      try {
        const res = await dispatch(handler, { url: '/unreadable.txt' });
        assert.equal(res.statusCode, 500);
        assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
        assert.equal(res.bodyText(), 'Internal server error');
      } finally {
        chmodSync(unreadablePath, 0o644);
        rmSync(unreadablePath, { force: true });
      }
    });
  });
});

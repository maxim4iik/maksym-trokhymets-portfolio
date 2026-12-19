import { createReadStream as fsCreateReadStream, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const localVercelScripts = new Set([
  '/_vercel/speed-insights/script.js',
  '/_vercel/insights/script.js'
]);

export const types = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.vcf': 'text/vcard; charset=utf-8',
  '.webp': 'image/webp',
  '.xml': 'application/xml; charset=utf-8'
});

function safeStat(targetPath) {
  try {
    return statSync(targetPath, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
}

function safeRealpath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return null;
  }
}

function sendText(res, statusCode, message, isHead) {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.writeHead(statusCode, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(isHead ? undefined : message);
}

export function isWithinRoot(candidatePath, rootDir) {
  if (typeof candidatePath !== 'string' || typeof rootDir !== 'string') {
    return false;
  }
  const resolvedRoot = resolve(rootDir);
  const rootPrefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`;
  const resolvedCandidate = resolve(candidatePath);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(rootPrefix);
}

export function parseRequestPathname(rawUrl) {
  let input;
  if (rawUrl == null || rawUrl === '') {
    input = '/';
  } else if (typeof rawUrl === 'string') {
    input = rawUrl;
  } else {
    return null;
  }

  let rawPathname;
  if (input.startsWith('/')) {
    rawPathname = input.split(/[?#]/, 1)[0];
  } else {
    try {
      const parsed = new URL(input);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      rawPathname = parsed.pathname;
    } catch {
      return null;
    }
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }

  if (!decoded.startsWith('/') || decoded.includes('\0')) {
    return null;
  }

  return decoded;
}

export function resolvePath(pathname, rootDir = process.cwd()) {
  if (typeof pathname !== 'string' || pathname.length === 0 || pathname.includes('\0')) {
    return null;
  }

  const resolvedRoot = resolve(rootDir);
  const normalized = pathname.replace(/\\/g, '/');
  const relativeTarget = normalized.startsWith('/') ? `.${normalized}` : normalized;
  let filePath = resolve(resolvedRoot, relativeTarget);

  if (!isWithinRoot(filePath, resolvedRoot)) {
    return null;
  }

  const initialStat = safeStat(filePath);
  let finalStat = initialStat;

  if (initialStat?.isDirectory()) {
    filePath = join(filePath, 'index.html');
    finalStat = null;
  } else if (!initialStat && !normalized.endsWith('/') && !extname(filePath)) {
    filePath = `${filePath}.html`;
    finalStat = null;
  }

  if (!isWithinRoot(filePath, resolvedRoot)) {
    return null;
  }

  if (finalStat === null) {
    finalStat = safeStat(filePath);
  }

  if (!finalStat?.isFile()) {
    return null;
  }

  const realRoot = safeRealpath(resolvedRoot);
  const realFile = safeRealpath(filePath);

  if (!realRoot || !realFile || !isWithinRoot(realFile, realRoot)) {
    return null;
  }

  return filePath;
}

export function createRequestHandler({ root = process.cwd(), createReadStream = fsCreateReadStream } = {}) {
  const resolvedRoot = resolve(root);

  return function handleRequest(req, res) {
    const isHead = req?.method === 'HEAD';
    const pathname = parseRequestPathname(req?.url);

    if (pathname === null) {
      sendText(res, 400, 'Bad request', isHead);
      return;
    }

    if (localVercelScripts.has(pathname)) {
      res.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/javascript; charset=utf-8'
      });
      res.end(isHead ? undefined : '/* Local Vercel telemetry stub for browser QA. */\n');
      return;
    }

    const filePath = resolvePath(pathname, resolvedRoot);

    if (!filePath) {
      sendText(res, 404, 'Not found', isHead);
      return;
    }

    const contentType = types[extname(filePath).toLowerCase()] || 'application/octet-stream';
    let stream;

    try {
      stream = createReadStream(filePath);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        sendText(res, 404, 'Not found', isHead);
      } else {
        sendText(res, 500, 'Internal server error', isHead);
      }
      return;
    }

    let opened = false;

    const cleanupStream = () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    };

    res.once('close', cleanupStream);

    stream.on('error', (err) => {
      res.off('close', cleanupStream);

      if (!res.headersSent && !opened) {
        if (err?.code === 'ENOENT') {
          sendText(res, 404, 'Not found', isHead);
        } else {
          sendText(res, 500, 'Internal server error', isHead);
        }
        return;
      }

      if (!res.writableEnded && !res.destroyed) {
        res.destroy();
      }
    });

    stream.once('open', () => {
      opened = true;

      if (res.writableEnded || res.destroyed) {
        cleanupStream();
        return;
      }

      res.writeHead(200, { 'Content-Type': contentType });

      if (isHead) {
        res.off('close', cleanupStream);
        cleanupStream();
        res.end();
        return;
      }

      stream.pipe(res);
    });
  };
}

export function createDevServer(options = {}) {
  return createServer(createRequestHandler(options));
}

function isDirectExecution() {
  const entryPath = process.argv[1];
  if (!entryPath) {
    return false;
  }

  const modulePath = fileURLToPath(import.meta.url);
  const resolvedEntry = resolve(entryPath);

  try {
    return realpathSync(resolvedEntry) === realpathSync(modulePath);
  } catch {
    return resolvedEntry === resolve(modulePath);
  }
}

if (isDirectExecution()) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';

  createDevServer().listen(port, host, () => {
    console.log(`Portfolio running at http://${host}:${port}`);
  });
}

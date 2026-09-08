import { createServer as createHttpServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { openJournalDb } from './journal-db.js';

const csp = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data:";
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml'
};

function sendJson(response, status, body, headers = {}, indent) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(body, null, indent));
}

function notFound(response) {
  sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
}

function badRequest(response, code, message) {
  sendJson(response, 400, { error: { code, message } });
}

function noContent(response) {
  response.writeHead(204);
  response.end();
}

function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export async function readJsonBody(request, maxBytes = 2 * 1024 * 1024) {
  const contentType = request.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    const error = new Error('Requests must use application/json.');
    error.code = 'invalid_content_type';
    throw error;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBytes) {
      const error = new Error('Request body is too large.');
      error.code = 'request_too_large';
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error();
    return body;
  } catch {
    const error = new Error('Request body must be valid JSON object.');
    error.code = 'invalid_json';
    throw error;
  }
}

export function createServer({ journal, publicDir }) {
  const root = path.resolve(publicDir);
  return createHttpServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/api/health') return sendJson(response, 200, { ok: true });
    const journalDate = /^\/api\/journal\/(\d{4}-\d{2}-\d{2})$/.exec(url.pathname)?.[1];
    const journalMonth = /^\/api\/journal\/month\/(\d{4}-\d{2})$/.exec(url.pathname)?.[1];
    const thoughtTypeId = /^\/api\/thought-types\/(\d+)$/.exec(url.pathname)?.[1];
    const thoughtId = /^\/api\/thoughts\/(\d+)$/.exec(url.pathname)?.[1];
    const wishlistId = /^\/api\/wishlist\/(\d+)$/.exec(url.pathname)?.[1];
    const id = (value) => Number(value);
    try {
      if (request.method === 'GET' && url.pathname === '/api/backup') {
        return sendJson(response, 200, journal.exportBackup(new Date()), { 'Content-Disposition': `attachment; filename="daybook-${localDateString()}.json"` }, 2);
      }
      if (request.method === 'POST' && url.pathname === '/api/restore') {
        return sendJson(response, 200, await journal.restoreBackup(await readJsonBody(request, 50 * 1024 * 1024)));
      }
      if (request.method === 'GET' && url.pathname === '/api/settings') return sendJson(response, 200, journal.getSettings());
      if (request.method === 'PUT' && url.pathname === '/api/settings') return sendJson(response, 200, journal.updateSettings(await readJsonBody(request)));
      if (request.method === 'GET' && url.pathname === '/api/dashboard') return sendJson(response, 200, journal.getDashboard({ month: url.searchParams.get('month'), today: localDateString() }));
      if (request.method === 'GET' && url.pathname === '/api/search') return sendJson(response, 200, journal.searchAll(url.searchParams.get('q') ?? '', localDateString()));
      if (request.method === 'GET' && url.pathname === '/api/thought-types') return sendJson(response, 200, journal.listThoughtTypes());
      if (request.method === 'POST' && url.pathname === '/api/thought-types') {
        const { name } = await readJsonBody(request);
        return sendJson(response, 201, journal.createThoughtType(name));
      }
      if (request.method === 'PUT' && thoughtTypeId) {
        const { name } = await readJsonBody(request);
        return sendJson(response, 200, journal.renameThoughtType(id(thoughtTypeId), name));
      }
      if (request.method === 'DELETE' && thoughtTypeId) {
        journal.deleteThoughtType(id(thoughtTypeId));
        return noContent(response);
      }
      if (request.method === 'GET' && url.pathname === '/api/thoughts') {
        const typeParam = url.searchParams.get('typeId');
        const typeId = typeParam === null || typeParam === '' ? null : Number(typeParam);
        return sendJson(response, 200, journal.searchThoughts({ query: url.searchParams.get('q') ?? '', typeId }));
      }
      if (request.method === 'POST' && url.pathname === '/api/thoughts') {
        const body = await readJsonBody(request);
        return sendJson(response, 201, journal.createThought({ typeId: body.typeId ?? null, title: body.title ?? null, content: body.content, now: new Date() }));
      }
      if (request.method === 'GET' && thoughtId) {
        const found = journal.getThought(id(thoughtId));
        return found ? sendJson(response, 200, found) : notFound(response);
      }
      if (request.method === 'PUT' && thoughtId) {
        const body = await readJsonBody(request);
        return sendJson(response, 200, journal.updateThought(id(thoughtId), { typeId: body.typeId ?? null, title: body.title ?? null, content: body.content, now: new Date() }));
      }
      if (request.method === 'DELETE' && thoughtId) {
        journal.deleteThought(id(thoughtId));
        return noContent(response);
      }
      if (request.method === 'GET' && url.pathname === '/api/wishlist') {
        return sendJson(response, 200, journal.listWishlistItems({ today: localDateString() }));
      }
      if (request.method === 'POST' && url.pathname === '/api/wishlist') {
        const body = await readJsonBody(request);
        return sendJson(response, 201, journal.createWishlistItem({ title: body.title, notes: body.notes ?? '', category: body.category, progress: body.progress, startsOn: body.startsOn, endsOn: body.endsOn ?? null, completedAt: body.completedAt ?? null, droppedAt: body.droppedAt ?? null, now: new Date() }));
      }
      if (request.method === 'PUT' && wishlistId) {
        const body = await readJsonBody(request);
        return sendJson(response, 200, journal.updateWishlistItem(id(wishlistId), { title: body.title, notes: body.notes ?? '', category: body.category, progress: body.progress, startsOn: body.startsOn, endsOn: body.endsOn ?? null, completedAt: body.completedAt ?? null, droppedAt: body.droppedAt ?? null, now: new Date() }));
      }
      if (request.method === 'DELETE' && wishlistId) {
        journal.deleteWishlistItem(id(wishlistId));
        return noContent(response);
      }
      if (request.method === 'GET' && journalDate) return sendJson(response, 200, journal.getDailyEntry(journalDate));
      if (request.method === 'PUT' && journalDate) {
        const { content } = await readJsonBody(request);
        if (typeof content !== 'string') return badRequest(response, 'invalid_entry', 'Content must be text.');
        return sendJson(response, 200, journal.saveDailyEntry(journalDate, content, new Date()));
      }
      if (request.method === 'GET' && journalMonth) return sendJson(response, 200, journal.listJournalMonth(journalMonth));
      if (request.method === 'GET' && url.pathname === '/api/journal/streak') return sendJson(response, 200, journal.getStreak(localDateString()));
    } catch (error) {
      if (error.code === 'request_too_large') return sendJson(response, 413, { error: { code: error.code, message: error.message } });
      if (error.code === 'invalid_content_type' || error.code === 'invalid_json') return badRequest(response, error.code, error.message);
      if (error.code === 'invalid_backup') return badRequest(response, error.code, error.message);
      if (error.code === 'duplicate_type') return sendJson(response, 409, { error: { code: error.code, message: error.message } });
      if (url.pathname.startsWith('/api/wishlist') && (error.code === 'invalid_input' || error.code === 'invalid_date_range')) {
        if (/not found/i.test(error.message)) return notFound(response);
        return badRequest(response, error.code === 'invalid_date_range' ? error.code : 'invalid_input', error.message);
      }
      if (url.pathname.startsWith('/api/thought') && error.code === 'invalid_input') {
        if (/not found/i.test(error.message)) return notFound(response);
        return badRequest(response, 'invalid_input', error.message);
      }
      if (['/api/settings', '/api/dashboard', '/api/search'].includes(url.pathname) && error.code === 'invalid_input') {
        return badRequest(response, 'invalid_input', error.message);
      }
      if (error.code === 'invalid_input') return badRequest(response, 'invalid_date', 'Date must be a real YYYY-MM-DD value.');
      console.error(`${request.method} ${url.pathname}`, error);
      return sendJson(response, 500, { error: { code: 'storage_error', message: 'Unable to access local journal storage.' } });
    }
    if (url.pathname.startsWith('/api/')) return notFound(response);
    if (request.method !== 'GET') return notFound(response);

    let filePath;
    try {
      const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      filePath = path.resolve(root, `.${pathname}`);
    } catch {
      return notFound(response);
    }
    if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) return notFound(response);

    try {
      const content = await readFile(filePath);
      const headers = { 'Content-Type': contentTypes[path.extname(filePath)] ?? 'application/octet-stream' };
      if (filePath === path.join(root, 'index.html')) headers['Content-Security-Policy'] = csp;
      response.writeHead(200, headers);
      response.end(content);
    } catch {
      notFound(response);
    }
  });
}

export async function startServer({ port = 4317, host = '127.0.0.1' } = {}) {
  const baseDir = path.dirname(fileURLToPath(import.meta.url));
  const dataDir = path.join(baseDir, 'data');
  await mkdir(dataDir, { recursive: true });
  const journal = openJournalDb({
    filePath: path.join(dataDir, 'journal.db'),
    beforeRestorePath: path.join(dataDir, 'journal-before-restore.db')
  });
  const server = createServer({ journal, publicDir: path.join(baseDir, 'public') });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, resolve);
    });
    return server;
  } catch (error) {
    journal.close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().then((server) => {
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}`;
    console.log(url);
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }).catch((error) => {
    if (error.code === 'EADDRINUSE') {
      console.error('Port 4317 is already in use. Close the other process and run start.cmd again.');
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  });
}

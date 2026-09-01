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
  '.js': 'text/javascript; charset=utf-8'
};

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function notFound(response) {
  sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
}

export function createServer({ journal, publicDir }) {
  void journal;
  const root = path.resolve(publicDir);
  return createHttpServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method !== 'GET') return notFound(response);
    if (url.pathname === '/api/health') return sendJson(response, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return notFound(response);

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

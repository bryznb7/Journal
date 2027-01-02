import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const kinds = {
  migration: { folder: 'apps/api/db/migrations', name: /^(\d{6})_(.+)\.up\.sql$/, width: 6 },
  adr: { folder: 'docs/adr', name: /^(\d{4})-(.+)\.md$/, width: 4 }
};

export function nextNumber(kind, root, { fetch = true } = {}) {
  const { folder, name, width } = kinds[kind];
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let fetched = fetch;
  if (fetch) {
    try { git('fetch', '--quiet', 'origin'); } catch { fetched = false; }
  }
  const found = new Map();
  const add = (files, where) => {
    for (const file of files) {
      const match = file.match(name);
      if (!match) continue;
      const places = found.get(file) ?? [];
      found.set(file, [...places, where]);
    }
  };
  add(readdirSync(path.join(root, folder)), 'this checkout');
  const branches = git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin', 'refs/heads').split('\n').filter(ref => ref && !ref.endsWith('/HEAD'));
  for (const branch of branches) add(git('ls-tree', '--name-only', branch, `${folder}/`).split('\n').map(file => path.posix.basename(file)), branch.replace(/^refs\/(remotes|heads)\//, ''));
  const main = new Set(branches.includes('refs/remotes/origin/main') ? [...found].filter(([, places]) => places.includes('origin/main')).map(([file]) => file) : []);
  const numbers = [...found.keys()].map(file => Number(file.match(name)[1]));
  const open = [...found].filter(([file]) => !main.has(file)).map(([file, places]) => ({ file, places }));
  return { next: String(Math.max(0, ...numbers) + 1).padStart(width, '0'), open, fetched };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const kind = process.argv[2];
  if (!kinds[kind]) {
    console.error('usage: node scripts/next-number.mjs <migration|adr>');
    process.exit(2);
  }
  const { next, open, fetched } = nextNumber(kind, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  console.log(`next ${kind}: ${next}`);
  for (const { file, places } of open) console.log(`not on origin/main yet: ${file} (${places.join(', ')})`);
  if (!fetched) console.log('origin could not be fetched, so a branch pushed since the last fetch is missing');
}

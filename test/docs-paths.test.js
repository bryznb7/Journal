import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { headingAnchors, markdownLinks, namedPaths, proseLines } from '../scripts/docs-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PATH_ROOTS = ['', 'apps/web/', 'apps/api/', 'apps/api/db/'];

const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

function markdownUnder(dir) {
  return readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const file = `${dir}/${name}`;
    if (file === 'docs/superpowers') return [];
    if (statSync(path.join(ROOT, file)).isDirectory()) return markdownUnder(file);
    return name.endsWith('.md') ? [file] : [];
  });
}

const maintainedDocs = () => ['README.md', 'AGENTS.md', 'CODING_STANDARDS.md', 'SECURITY.md', ...markdownUnder('docs')];
const currentPages = () => ['docs/CODEBASE.md', ...['tutorials', 'how-to', 'reference', 'explanation'].flatMap((dir) => markdownUnder(`docs/${dir}`))];
const pagesNamingPaths = () => [...currentPages(), 'README.md', 'AGENTS.md', 'CODING_STANDARDS.md', 'SECURITY.md', 'PRODUCT.md', ...markdownUnder('docs/agents'), ...markdownUnder('.claude/skills')];
const RUNTIME_PATHS = [/^deploy\/\.env$/, /^data\//, /^apps\/web\/\.auth\//, /^apps\/web\/test-results\//];
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const TRACKED = new Set(
  execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, env: gitEnv, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)
    .flatMap((file) => file.split('/').map((_, i, parts) => (i === parts.length - 1 ? file : [parts.slice(0, i + 1).join('/'), `${parts.slice(0, i + 1).join('/')}/`])).flat()),
);
const tracked = (relative) => TRACKED.has(relative.split(path.sep).join('/'));
const pathExists = (named) => RUNTIME_PATHS.some((pattern) => pattern.test(named)) || PATH_ROOTS.some((root) => tracked(root + named));

test('markdownLinks finds relative links and skips code, URLs and mail', () => {
  const md = '[a](docs/x.md) [b](../y.md#part) [c](https://e.test) [d](mailto:a@e.test) `[e](z.md)`\n```\n[f](w.md)\n```';
  assert.deepEqual(markdownLinks(md), ['docs/x.md', '../y.md#part']);
});

test('namedPaths finds backticked repo paths, not routes or globs', () => {
  assert.deepEqual(namedPaths('`scripts/ci.sh` `lib/crypto.ts` `/api/health` `apps/web/e2e/` `*.md` `npm test`'), ['scripts/ci.sh', 'lib/crypto.ts', 'apps/web/e2e/']);
});

test('namedPaths skips placeholders, packages, media types, hosts, git refs and fenced code', () => {
  const skipped = ['hotfix/**', 'dearo/e1/<user id>/media', 'dearo/e1/...', 'hotfix/vX.Y.Z', 'YYYY/MM/DD.txt', '~/nowment-load.env', '@playwright/test', 'next/image', 'multipart/form-data', 'audio/webm;codecs=opus', 'linux/amd64', 'github.com/go-webauthn/webauthn', 'ghcr.io/bryznb7/nowment-api', 'honnef.co/go/tools', 'http://127.0.0.1:4318', 'origin/main', 'bryznb7/merge-back'];
  assert.deepEqual(namedPaths(skipped.map((token) => `\`${token}\``).join(' ')), []);
  assert.deepEqual(namedPaths('```\n`a/b.md`\n```\n~~~~\n~~~\n`c/d.md`\n~~~~\n`e/f.md`'), ['e/f.md']);
});

test('a backtick line whose info string holds a backtick opens no fence', () => {
  assert.deepEqual(namedPaths('``````x``` inline\n`a/b.md`'), ['a/b.md']);
  assert.deepEqual(markdownLinks('``````x``` inline\n[a](b.md)'), ['b.md']);
});

test('headingAnchors keeps underscores and gives a repeat the next free suffix', () => {
  assert.deepEqual(headingAnchors('## NOWMENT_ORIGIN and co-op\n## Deploy\n## Deploy\n## Deploy-1'), ['nowment_origin-and-co-op', 'deploy', 'deploy-1', 'deploy-1-1']);
});

test('a missing path passes only when it is a listed runtime path', () => {
  for (const named of ['deploy/.env', 'data/backups/gone.log', 'apps/web/.auth/gone.json']) assert.ok(pathExists(named), named);
  for (const named of ['apps/web/data/gone.ts', 'internal/data/gone.go', 'deploy/gone/.env']) assert.ok(!pathExists(named), named);
});

test('a path counts only when git tracks it, so an ignored file on disk does not', () => {
  for (const named of ['scripts/ci.sh', 'scripts/', 'apps/web/e2e', 'lib/crypto.ts']) assert.ok(pathExists(named), named);
  for (const named of ['node_modules/', 'apps/web/node_modules/', 'apps/web/.next/']) assert.ok(!pathExists(named), named);
});

test('headingAnchors slugs headings the way GitHub does, numbering repeats and skipping code', () => {
  assert.deepEqual(headingAnchors('# The `dc` [command](x.md), again\n## Deploy\n### Deploy\n```\n# not a heading\n```'), ['the-dc-command-again', 'deploy', 'deploy-1']);
});

test('every relative link in the maintained docs resolves, anchors included', () => {
  const broken = [];
  for (const doc of maintainedDocs()) {
    for (const link of markdownLinks(read(doc))) {
      const [target, fragment] = link.split('#');
      const file = target ? path.resolve(ROOT, path.dirname(doc), decodeURIComponent(target)) : path.join(ROOT, doc);
      if (!tracked(path.relative(ROOT, file))) broken.push(`${doc} links to missing ${link}`);
      else if (fragment && file.endsWith('.md') && !headingAnchors(readFileSync(file, 'utf8')).includes(fragment)) broken.push(`${doc} links to missing anchor ${link}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('every path named in the docs pages, the root files and the skills exists', () => {
  const missing = [];
  for (const doc of pagesNamingPaths()) {
    proseLines(read(doc)).forEach((line, i) => {
      for (const named of namedPaths(line)) {
        if (!pathExists(named)) missing.push(`${doc}:${i + 1} names missing path ${named}`);
      }
    });
  }
  assert.deepEqual(missing, []);
});

test('no maintained doc or skill points to a README section that moved', () => {
  const moved = /(?<![\w/])README(?!\.md\/)[^|\n[]{0,80}(Deploy|Rollback|Restore production|Restore drill|Breach plan|Operations|Rotation|Google Play|Monthly|Nightly backup|Launch|Go\/no-go|Edge cases|Daily backups|Full database backup|Site notice|Invite someone|Load test|Storage|Usage|Alerts|Logs|Disk alert|Email health|Measures|Data migration|Data safety)(?!\/)/i;
  const files = [...maintainedDocs(), ...markdownUnder('.claude/skills')].filter((f) => f !== 'README.md');
  assert.deepEqual(files.filter((f) => moved.test(read(f))), []);
});

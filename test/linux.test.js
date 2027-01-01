import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { files, useContainer, worktreeMounts } from './linux.mjs';

test('the Linux tests use the container only on Windows with Docker running, and never when native is asked for', () => {
  const docker = () => true;
  assert.equal(useContainer({ platform: 'win32', docker }), true);
  assert.equal(useContainer({ platform: 'win32', native: '1', docker }), false);
  assert.equal(useContainer({ platform: 'win32', docker: () => false }), false);
  const unasked = () => assert.fail('Docker is only looked for on Windows');
  assert.equal(useContainer({ platform: 'linux', docker: unasked }), false);
  assert.equal(useContainer({ platform: 'darwin', docker: unasked }), false);
});

test('a worktree gets a .git file that the container can follow, and a plain clone needs none', () => {
  assert.deepEqual(worktreeMounts('C:/repo/.git', 'C:/repo/.git', 'C:/tmp/git'), { mounts: [] });
  assert.deepEqual(worktreeMounts('C:/repo/.git/worktrees/topic', 'C:/repo/.git', 'C:/tmp/git'), {
    link: 'gitdir: /gitdir/worktrees/topic\n',
    mounts: ['-v', 'C:/repo/.git:/gitdir:ro', '-v', 'C:/tmp/git:/repo/.git:ro'],
  });
});

test('npm test runs every root test file exactly once', () => {
  const script = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.test;
  assert.match(script, /&& node test\/linux\.mjs &&/);
  const named = script.match(/test\/\S+\.test\.js/g);
  const all = readdirSync(new URL('.', import.meta.url)).filter((name) => name.endsWith('.test.js')).map((name) => `test/${name}`);
  assert.deepEqual([...named, ...files].sort(), all.sort());
  for (const file of files) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const text = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const json = (path) => JSON.parse(text(path));

test('release-please makes v-tags from 1.0.0 with the four changelog headings in order', () => {
  const c = json('release-please-config.json');
  assert.match(c['bootstrap-sha'], /^[0-9a-f]{40}$/);
  assert.equal(c['include-component-in-tag'], false);
  assert.equal(c['include-v-in-tag'], true);
  const p = c.packages['.'];
  assert.equal(p['release-type'], 'simple');
  assert.equal(p['initial-version'], '1.0.0');
  assert.equal(p['changelog-path'], 'CHANGELOG.md');
  const shown = p['changelog-sections'].filter((s) => !s.hidden);
  assert.deepEqual(shown.map((s) => [s.type, s.section]), [['feat', 'Features'], ['fix', 'Bug Fixes'], ['perf', 'Performance']]);
  assert.deepEqual(p['changelog-sections'].filter((s) => s.hidden).map((s) => s.type).sort(), ['build', 'chore', 'ci', 'docs', 'refactor', 'revert', 'style', 'test']);
});

test('the manifest is empty before v1.0.0 or holds one version', () => {
  const m = json('.release-please-manifest.json');
  assert.ok(Object.keys(m).length === 0 || /^\d+\.\d+\.\d+$/.test(m['.']));
});

test('release.yml releases from main and hotfix branches against the branch it ran on', () => {
  const w = text('.github/workflows/release.yml');
  assert.match(w, /branches:\s*\[\s*main,\s*"hotfix\/\*\*"\s*\]/);
  assert.match(w, /googleapis\/release-please-action@v5/);
  assert.match(w, /target-branch: \$\{\{ github\.ref_name \}\}/);
  assert.match(w, /cancel-in-progress: false/);
});

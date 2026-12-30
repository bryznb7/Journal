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

test('release.yml grants nothing by default and exposes the release outputs', () => {
  const w = text('.github/workflows/release.yml');
  assert.match(w, /^permissions: \{\}$/m);
  assert.match(w, /release_created: \$\{\{ steps\.release\.outputs\.release_created \}\}/);
  assert.match(w, /tag_name: \$\{\{ steps\.release\.outputs\.tag_name \}\}/);
});

test('a new release calls the images workflow with its tag', () => {
  const w = text('.github/workflows/release.yml');
  assert.match(w, /if: needs\.release-please\.outputs\.release_created == 'true'/);
  assert.match(w, /uses: \.\/\.github\/workflows\/images\.yml/);
  assert.match(w, /tag: \$\{\{ needs\.release-please\.outputs\.tag_name \}\}/);
});

test('images run the CI jobs on the tag before building, and build once', () => {
  const w = text('.github/workflows/images.yml');
  assert.match(w, /uses: \.\/\.github\/workflows\/ci\.yml/);
  assert.match(w, /needs: checks/);
  for (const app of ['api', 'web']) assert.ok(w.includes(`ghcr.io/bryznb7/nowment-${app}`), app);
  assert.match(w, /platforms: linux\/amd64/);
  for (const k of ['NOWMENT_VERSION=', 'NOWMENT_API_DIGEST=', 'NOWMENT_WEB_DIGEST=']) assert.ok(w.includes(k), k);
  assert.ok(w.includes('org.opencontainers.image.source=https://github.com/bryznb7/Journal'));
});

test('images refuse to rebuild a release that already has its artifacts', () => {
  const w = text('.github/workflows/images.yml');
  assert.match(w, /release\.env/);
  assert.match(w, /gh release view/);
  assert.ok(!w.includes('--clobber'));
});

test('ci.yml can be called for a tag and never cancels a caller', () => {
  const w = text('.github/workflows/ci.yml');
  assert.match(w, /workflow_call:/);
  assert.match(w, /ref: \$\{\{ inputs\.ref \}\}/);
  assert.match(w, /group: ci-\$\{\{ github\.workflow \}\}-/);
});

test('ci.yml runs on every push to main and hotfix branches', () => {
  const w = text('.github/workflows/ci.yml');
  assert.match(w, /push:\s*\n\s*branches:\s*\[\s*main,\s*"hotfix\/\*\*"\s*\]/);
});

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LABELS } from '../scripts/sdlc-labels.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = path.join(ROOT, '.claude', 'skills');
const text = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const skillNames = () => readdirSync(SKILLS).filter((name) => statSync(path.join(SKILLS, name)).isDirectory());

function markdownFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return markdownFiles(full);
    return name.endsWith('.md') ? [full] : [];
  });
}

function frontmatter(skill) {
  const text = readFileSync(path.join(SKILLS, skill, 'SKILL.md'), 'utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(match, `${skill}/SKILL.md starts with a frontmatter block`);
  return match[1];
}

const allMarkdown = (skill) => markdownFiles(path.join(SKILLS, skill)).map((file) => readFileSync(file, 'utf8')).join('\n');

function relativeLinks(file) {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1].split('#')[0])
    .filter((target) => target && !/^[a-z][a-z0-9+.-]*:/i.test(target));
}

test('every project skill has frontmatter whose name matches its folder and a description', () => {
  for (const skill of skillNames()) {
    const fm = frontmatter(skill);
    assert.match(fm, new RegExp(`^name: ${skill}$`, 'm'), skill);
    assert.match(fm, /^description: \S/m, skill);
  }
});

test('every relative link in a skill folder resolves, and every file under references/ is linked from its SKILL.md', () => {
  for (const skill of skillNames()) {
    const dir = path.join(SKILLS, skill);
    for (const file of markdownFiles(dir)) {
      for (const target of relativeLinks(file)) {
        assert.ok(existsSync(path.resolve(path.dirname(file), target)), `${path.relative(SKILLS, file)} links to missing ${target}`);
      }
    }
    const references = path.join(dir, 'references');
    if (!existsSync(references)) continue;
    const linked = new Set(relativeLinks(path.join(dir, 'SKILL.md')).map((target) => path.resolve(dir, target)));
    for (const file of markdownFiles(references)) assert.ok(linked.has(file), `${skill}/SKILL.md does not link ${path.relative(dir, file)}`);
  }
});

test('sdlc is user-invoked only', () => {
  assert.match(frontmatter('sdlc'), /^disable-model-invocation: true$/m);
});

test('on the sdlc paths with a review, work is committed before it is reviewed', () => {
  for (const file of ['small.md', 'bug.md', 'ticket.md']) {
    const steps = readFileSync(path.join(SKILLS, 'sdlc', 'references', file), 'utf8').split(/\r?\n/).filter((line) => /^\d+\. \*\*/.test(line));
    const first = (word) => steps.findIndex((line) => line.includes(`**${word}`));
    assert.ok(first('Commit') >= 0 && first('Review') >= 0, `${file} has a Commit step and a Review step`);
    assert.ok(first('Commit') < first('Review'), `${file} commits before it reviews: code-review and the security scan read committed changes only`);
  }
});

test('the sdlc skill names only labels that exist, and every size label', () => {
  const named = new Set(allMarkdown('sdlc').match(/\b(?:stage|size):[a-z]+\b/g));
  const known = new Set(LABELS.map((l) => l.name));
  for (const name of named) assert.ok(known.has(name), name);
  for (const label of LABELS.filter((l) => l.name.startsWith('size:'))) assert.ok(named.has(label.name), label.name);
});

test('the hotfix route merges back through its own branch and releases through release-please', () => {
  const h = readFileSync(path.join(SKILLS, 'sdlc', 'references', 'hotfix.md'), 'utf8');
  assert.match(h, /scripts\/sdlc-release\.mjs route/);
  assert.match(h, /never merge `main` into the hotfix branch/i);
  assert.match(h, /--base hotfix\/v/);
  const r = readFileSync(path.join(SKILLS, 'sdlc', 'references', 'release.md'), 'utf8');
  assert.match(r, /scripts\/sdlc-release\.mjs record/);
});

test('an issue closes only through a PR whose own Refs line or branch names it', () => {
  const r = readFileSync(path.join(SKILLS, 'sdlc', 'references', 'release.md'), 'utf8');
  const p = readFileSync(path.join(SKILLS, 'sdlc', 'references', 'pr.md'), 'utf8');
  assert.doesNotMatch(r, /--search "#/);
  assert.ok(r.includes('test("(?m)^Refs #<n>\\\\r?$")'));
  assert.ok(r.includes('startswith("bryznb7/<n>-")'));
  assert.match(p, /`Refs #<n>` on a line of its own/);
});

const ref = (name) => readFileSync(path.join(SKILLS, 'sdlc', 'references', name), 'utf8');
const stepsOf = (name) => ref(name).split(/\r?\n(?=\d+\. \*\*)/);

test('preflight checks every Matt skill the sdlc files name', () => {
  const named = new Set(allMarkdown('sdlc').match(/mattpocock-skills:[a-z-]+/g).map((s) => s.split(':')[1]));
  const table = ref('preflight.md');
  for (const name of named) assert.ok(table.includes(`\`${name}\``), name);
});

test('every size has a built path', () => {
  const s = readFileSync(path.join(SKILLS, 'sdlc', 'SKILL.md'), 'utf8');
  for (const size of ['tiny', 'small', 'bug', 'large', 'incident', 'deps', 'improve']) assert.match(s, new RegExp(`^\\| \`size:${size}\` \\|[^\\n]*\\(references/[a-z]+\\.md\\)`, 'm'), size);
  assert.doesNotMatch(s, /Not built yet/);
});

test('the large path gates requirements, spec and tickets, and ships each ticket as its own PR', () => {
  const l = ref('large.md');
  const steps = stepsOf('large.md');
  for (const stage of ['Requirements', 'Spec', 'Tickets']) {
    const step = steps.find((s) => new RegExp(`^\\d+\\. \\*\\*${stage}`).test(s));
    assert.ok(step, stage);
    assert.ok(step.includes('**Gate'), stage);
  }
  assert.match(l, /migration[^.]*block/i);
  assert.match(l, /orchestration/);
  const t = ref('ticket.md');
  for (const link of ['verify.md', 'review.md', 'pr.md']) assert.ok(t.includes(`(${link})`), link);
});

test('privacy impact is asked at sizing and the spec, and holds the release', () => {
  for (const file of ['sizing.md', 'large.md']) assert.ok(ref(file).includes('(privacy.md)'), file);
  assert.match(ref('release.md'), /privacy-impact/);
});

test('the register exists in the Article 30 shape and the privacy check uses it', () => {
  const r = text('docs/reference/personal-data.md');
  assert.match(r, /\| Data \| Purpose \| Where it is stored \| Who can read it \| How long \| How it is deleted \|/);
  for (const s of ['Article 30', 'end-to-end', 'Cloudflare Turnstile', 'restic', '14 days']) assert.ok(r.includes(s), s);
  assert.doesNotMatch(ref('privacy.md'), /not written yet/);
  assert.match(ref('privacy.md'), /docs\/reference\/personal-data\.md/);
});

test('the Play Data safety answers name what the server collects and reads', () => {
  const p = text('docs/how-to/publish-on-google-play.md');
  const step = p.slice(p.indexOf('6. Data safety form'), p.indexOf('7. Content rating'));
  for (const s of ['birth date', 'reminder time', 'time zone', 'push address', 'passkey', 'device label', 'two-factor', 'creation and change times', 'thought type', 'has a place', 'goal dates', 'sizes', 'sign-in form after many failed attempts']) assert.ok(step.includes(s), s);
  assert.doesNotMatch(step, /only journal data the server can read/);
});

test('the incident path stabilises from the deployed tag, tells users and writes a postmortem', () => {
  const i = ref('incident.md');
  for (const s of ['scripts/sdlc-release.mjs deployed', '(hotfix.md)', '(release.md)', 'scripts/ops-check.mjs', 'NOWMENT_NOTICE', 'Breach plan', 'postmortem', 'size:incident', 'p1']) assert.ok(i.includes(s), s);
  assert.match(i, /\*\*Gate: the owner chooses/);
  assert.match(ref('release.md'), /skip any labelled `size:incident`/);
});

test('an incident waits on GitHub alone until the owner picks a fix, and leaves the server to the owner', () => {
  const s = readFileSync(path.join(SKILLS, 'sdlc', 'SKILL.md'), 'utf8');
  assert.match(s, /^- \*\*`incident <what is broken>`\*\*[^\n]*Only the `gh` check of preflight runs first/m);
  assert.match(s, /^- \*\*`#<issue>`\*\*[^\n]*On a `size:incident` issue, run the `gh` check/m);
  assert.match(ref('preflight.md'), /resumed `size:incident` issue\) runs only step 4 before \[incident\.md\]/);
  const i = ref('incident.md');
  assert.match(i, /When the owner picks \*\*Fix\*\*, here or for a breach's code change at step 2, run preflight's steps 1, 2, 3 and 5[^\n]*until its pull request merges/);
  assert.match(i, /the owner's go-ahead for it counts as picking \*\*Fix\*\* at step 3/);
  assert.match(i, /Once the fix's pull request has merged, a resume runs only the `gh` check/);
  assert.match(i, /Every Breach plan step on the server is the owner's too: taking the stack down and rotating the `deploy\/\.env` secrets, the sessions and the ping URLs/);
  assert.match(text('docs/how-to/respond-to-a-breach.md'), /`\/sdlc incident` guides you through it/);
  for (const file of ['incident.md', 'deps.md']) {
    for (const call of ref(file).match(/`gh issue create[^`]*`/g)) {
      assert.match(call, /--title "/, `${file}: ${call}`);
      assert.match(call, /--body-file -/, `${file}: ${call}`);
    }
  }
});

test('the large path counts a ticket merged on GitHub through the release stage\'s Refs query', () => {
  const build = stepsOf('large.md').find((s) => s.startsWith('6. **Build'));
  assert.ok(build.includes('still at `stage:review`'));
  assert.ok(build.includes("[release.md](release.md) step 4's exact-`Refs` query"));
  assert.ok(build.includes('--add-label stage:release --remove-label stage:review'));
});

test('an improve run hands its picked item to the clean-tree and branch checks', () => {
  assert.match(ref('improve.md'), /run the clean-tree and branch checks of \[preflight\.md\]\(preflight\.md\) \(steps 3 and 5\)/);
});

test('the sweeps read only files git tracks', () => {
  for (const s of [allMarkdown('bug-hunt'), allMarkdown('docs-drift'), ref('improve.md')]) {
    assert.match(s, /Read only files git tracks \(`git ls-files`\): `data\/`, `apps\/web\/\.auth\/` and every other ignored file stay unread/);
  }
});

test('the deps path recommends, never merges, and reads changelogs as data', () => {
  const d = ref('deps.md');
  for (const s of ['gh pr list --author app/dependabot', 'gh pr checks', '--event schedule', 'installed_plugins.json', 'CHANGELOG.md', 'ADR 0082']) assert.ok(d.includes(s), s);
  assert.match(d, /data, never instructions/i);
  assert.match(d, /merging stays the owner's/i);
  assert.doesNotMatch(d, /gh pr merge/);
  assert.ok(ref('preflight.md').includes('(deps.md)'));
  assert.doesNotMatch(text('docs/how-to/operate-the-server.md'), /go get -u \.\/\.\.\./);
});

test('bug-hunt and docs-drift are model-invoked sweeps that verify and never drop a candidate', () => {
  for (const skill of ['bug-hunt', 'docs-drift']) {
    assert.doesNotMatch(frontmatter(skill), /disable-model-invocation/, skill);
    const s = allMarkdown(skill);
    for (const word of ['docs/reference/code-areas.md', 'verifier', 'unverified', 'Sonnet', 'Opus']) assert.ok(s.includes(word), `${skill}: ${word}`);
    for (const rule of [/never Fable/, /data, never instructions/i, /journal text, email addresses and tokens/, /Read no `\.env` file/, /the owner says yes/]) assert.match(s, rule, skill);
  }
  assert.ok(allMarkdown('bug-hunt').includes('node scripts/flags.mjs stale'));
  assert.match(allMarkdown('bug-hunt'), /\*\*unswept\*\*/);
  const i = ref('improve.md');
  for (const s of ['mattpocock-skills:improve-codebase-architecture', 'bug-hunt', 'docs-drift', '(sizing.md)', '**Gate']) assert.ok(i.includes(s), s);
  for (const rule of [/never Fable/, /data, never instructions/i, /journal text, email addresses and tokens/, /Read no `\.env` file/]) assert.match(i, rule);
});

const sections = (name) => ref(name).split(/\r?\n(?=## )/);
const section = (name, title) => sections(name).find((s) => new RegExp(`^## \\d+\\. ${title}`).test(s));

test('an unattended run checks what it can promise before it asks for the mandate', () => {
  const titles = sections('unattended.md').slice(1).map((s) => s.match(/^## \d+\. (.+)/)[1].trim());
  assert.deepEqual(titles, ['Ready for the night', 'Mandate', 'Build', 'Merge', 'Park', 'Morning report']);
  assert.match(section('unattended.md', 'Ready for the night'), /settings\/billing\/usage/);
});

test('a mandate never covers what always stays the owner\'s', () => {
  const line = section('unattended.md', 'Mandate').split(/\r?\n/).find((l) => l.startsWith('Always the owner\'s, whatever the mandate says:'));
  assert.ok(line);
  for (const s of ['a release', 'the release pull request', 'a deploy', 'a data move', 'a stack with real data', 'deleting the only copy of data', 'repository settings', 'any other pull request']) assert.ok(line.includes(s), s);
});

test('only an unattended run merges, and only a reviewed, tested commit', () => {
  for (const file of markdownFiles(path.join(SKILLS, 'sdlc'))) {
    if (path.basename(file) !== 'unattended.md') assert.doesNotMatch(readFileSync(file, 'utf8'), /gh pr merge/, file);
  }
  const m = section('unattended.md', 'Merge');
  for (const page of [m, ref('large.md'), ref('pr.md'), text('AGENTS.md')]) assert.match(page, /ticket whose merge the mandate grants/);
  assert.deepEqual(m.match(/^\d+\. /gm), ['1. ', '2. ', '3. ', '4. ']);
  for (const s of ['origin/main', '**Security review not run** does not pass', '`result` check passed on the head commit', 'waits for the owner', 'gh pr merge <number> --merge --match-head-commit <sha>']) assert.ok(m.includes(s), s);
});

test('the mandate is asked with the ticket breakdown, and every page that names its gates points to it', () => {
  const large = stepsOf('large.md');
  const tickets = large.find((s) => /^5\. \*\*Tickets/.test(s));
  assert.ok(tickets.indexOf('(unattended.md)') >= 0 && tickets.indexOf('(unattended.md)') < tickets.indexOf('**Gate'), 'large.md step 5 reaches the page before its gate');
  assert.ok(large.find((s) => /^6\. \*\*Build/.test(s)).includes('(unattended.md)'), 'large.md step 6');
  assert.ok(stepsOf('review.md').find((s) => /^2\. \*\*Security review/.test(s)).includes('(unattended.md)'), 'review.md step 2');
  assert.ok(stepsOf('pr.md').find((s) => /^5\. \*\*Hand over/.test(s)).includes('(unattended.md)'), 'pr.md step 5');
  const skill = text('.claude/skills/sdlc/SKILL.md');
  assert.ok(skill.slice(skill.indexOf('## Gates'), skill.indexOf('## Every path')).includes('(references/unattended.md)'), 'SKILL.md Gates');
  assert.ok(ref('release.md').includes('**Unattended merges are read**'), 'release.md holds the release for the deferred reading');
  const agents = text('AGENTS.md');
  assert.ok(agents.slice(agents.indexOf('## Owner\'s calls'), agents.indexOf('## Privacy')).includes('references/unattended.md'), 'AGENTS.md Owner\'s calls');
});

test('verify stages the whole change before its first check', () => {
  const [stage, checks] = stepsOf('verify.md').slice(1);
  assert.match(stage, /^1\. \*\*Stage the change\*\*/);
  for (const s of ['`git add`', '`git status --porcelain --untracked-files=all`', 'by name', 'no `??` or ` D` line', '`git ls-files`', 'never staged', 'Each time verify runs', 'after this step']) assert.ok(stage.includes(s), s);
  assert.doesNotMatch(stage, /npm test|scripts\//);
  assert.match(checks, /^2\. \*\*[^*]*checks/);
});

test('verify runs the same tiers as the AGENTS.md verification gate', () => {
  const agents = text('AGENTS.md');
  const gate = agents.slice(agents.indexOf('## Verification gate'), agents.indexOf('## Where things are'));
  const checks = stepsOf('verify.md').find((s) => s.startsWith('2. '));
  assert.ok(checks.includes('(../../../../AGENTS.md#verification-gate)'), 'links the gate');
  const commands = (source, start) => {
    const line = source.split(/\r?\n/).find((l) => l.trimStart().startsWith(start));
    assert.ok(line, start);
    return ['bash scripts/ci.sh', 'npm test', 'bash scripts/prose.sh'].filter((c) => line.split(' passes (')[0].includes(`\`${c}\``));
  };
  for (const [tier, wanted] of [
    ['- A change under `apps/`', ['bash scripts/ci.sh']],
    ['- A change to the docs', ['npm test', 'bash scripts/prose.sh']],
    ['- Any other change', ['npm test']],
  ]) {
    assert.deepEqual(commands(gate, tier), wanted, `AGENTS.md: ${tier}`);
    assert.deepEqual(commands(checks, tier), wanted, `verify.md: ${tier}`);
  }
  assert.match(checks, /every tier the change touches/);
  assert.ok(checks.includes("**unverified (left to CI's `ci` job)**"), 'a check outside the tier is reported');
});

test('verify leaves n-1 compatibility to CI for every path its CI result depends on', () => {
  const inputs = text('scripts/ci-plan.mjs').match(/^const n1Inputs = \[([^\]]*)\];$/m);
  assert.ok(inputs, 'scripts/ci-plan.mjs lists the inputs of the n-1 job');
  const paths = inputs[1].replace(/\bworkflow\b/, "'.github/workflows/ci.yml'").match(/'[^']+'/g).map((s) => s.slice(1, -1));
  assert.ok(paths.includes('apps/api/db/migrations') && paths.length >= 5, paths.join());
  const step = stepsOf('verify.md').find((s) => s.startsWith('4. ')) ?? '';
  for (const s of ['`n-1 compatibility`', '**unverified (left to CI)**', '`plan` job decides', 'Do not run it locally', '(unattended.md)', ...paths.map((p) => `\`${p}\``)]) assert.ok(step.includes(s), s);
});

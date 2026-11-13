// The owner's briefing for the daybook-company AI company: what needs a decision, whether work is shipping, quality and spend.
// Read-only. Reads the CEO notebook (board.md, scorecard.md, decisions.md) and git merge history on every page load.
// Usage: node scripts/company-dashboard.mjs [notebook dir]   (default: <repo>/.worktrees/company-notebook/company)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PORT = 4400;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Every Markdown pipe table in `md`, as {head, rows}. A lone row followed by prose is its own (empty) table, so a stray row
// above the real header never shifts the columns.
export function parseTables(md) {
  const out = [];
  let cur = null;
  for (const line of md.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) { cur = null; continue; }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/`/g, ''));
    if (!cur) { cur = { head: cells, rows: [] }; out.push(cur); continue; }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    cur.rows.push(Object.fromEntries(cur.head.map((h, i) => [h, cells[i] ?? ''])));
  }
  return out;
}

const rowsWith = (md, col) => parseTables(md).find((t) => t.head.includes(col))?.rows ?? [];

// One task per board row, classified for the owner: decide (blocked, waiting, or held for owner review), running,
// review (finished with an open review finding) or done.
export function readNotebook({ board, scorecard, decisions }) {
  const log = rowsWith(decisions, 'Why');
  const tasks = rowsWith(board, 'Status').map((r) => {
    const step = r['Step reached'] ?? '';
    const review = step.match(/open (\w+) review[^:]*:?\s*([^;]*)/i);
    const hold = /do not merge|without owner review|redesign/i.test(step) || ['blocked', 'waiting for owner'].includes(r.Status);
    const kind = hold ? 'decide' : r.Status === 'in progress' ? 'running' : review ? 'review' : 'done';
    return {
      task: r.Task, dept: r.Department, branch: r.Branch, status: r.Status, updated: r.Updated, step, kind,
      severity: review?.[1]?.toLowerCase() ?? '', note: (review ? review[2] : step).trim(),
      why: log.find((d) => d.Task === r.Task)?.Why ?? '',
    };
  });
  const cycles = rowsWith(scorecard, 'First-pass green').map((r) => {
    const t = (r.Tokens ?? '').match(/([\d.]+)m weighted of ([\d.]+)m/) ?? [];
    const g = (r['First-pass green'] ?? '').match(/(\d+) of (\d+)/) ?? [];
    return { cycle: r.Cycle, tasks: parseInt(r.Tasks, 10) || 0, spent: +t[1] || 0, cap: +t[2] || 0, green: +g[1] || 0, of: +g[2] || 0 };
  });
  return { tasks, cycles };
}

// Branch names from merge-commit subjects. Fix branches are deleted after merging, so history is the record, not refs.
export function parseMergeSubjects(text) {
  return new Set(text.split(/\r?\n/)
    .map((s) => s.match(/(?:^Merge (?:branch ')?|from [\w.-]+\/)((?:fix|feature)\/[\w./-]+?)'?$/)?.[1]).filter(Boolean));
}

function mergedBranches(cwd, ref) {
  try { return parseMergeSubjects(execFileSync('git', ['log', ref, '--merges', '--format=%s'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return new Set(); } // ref missing (no origin yet): nothing counts as merged there
}

const say = (n) => ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] ?? String(n);
const title = (s) => { const t = s.replace(/-/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
// The bug in plain words, from the CEO's decision log ("... (bug hunt wf_x, item 3/16): <bug>. maxAgents 25").
const problem = (t) => (t.why.match(/\):\s*(.+?)(?:\.?\s*maxAgents.*)?$/)?.[1] ?? t.note).replace(/\.$/, '');
const HOLD = /do not merge|without owner review/i;

// Everything the page shows, computed from the notebook and the sets of branches merged into main and origin/main.
export function briefing({ tasks, cycles }, { onMain, onGitHub }) {
  const fixes = tasks.filter((t) => t.branch.startsWith('fix/'));
  const finished = fixes.filter((t) => t.kind === 'done' || t.kind === 'review');
  const decisions = tasks.filter((t) => t.kind === 'decide').map((t) => {
    const urgent = HOLD.test(t.step) && onMain.has(t.branch);
    const ask = urgent ? 'It was merged before your review. Check it before the next deploy.'
      : HOLD.test(t.step) ? 'Review it before it is merged.'
      : /redesign/i.test(t.step) ? 'Choose a new approach, or drop it.'
      : t.status === 'waiting for owner' ? 'Give the go-ahead, or stop it.' : 'Unblock it, or drop it.';
    return { title: title(t.task), problem: problem(t), ask, urgent, instruction: `/daybook-company look at ${t.task} (${t.branch})` };
  }).sort((a, b) => b.urgent - a.urgent);
  const rank = { high: 0, medium: 1, low: 2 };
  const followUps = tasks.filter((t) => t.kind === 'review').sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3))
    .map((t) => ({ title: title(t.task), problem: problem(t), note: t.note, severity: t.severity }));
  const depts = [...new Set(tasks.map((t) => t.dept))].map((name) => {
    const own = tasks.filter((t) => t.dept === name), c = (k) => own.filter((t) => t.kind === k).length;
    return { name, total: own.length, clean: c('done'), follow: c('review'), wait: c('decide') };
  });
  const green = cycles.reduce((s, c) => s + c.green, 0), of = cycles.reduce((s, c) => s + c.of, 0);
  const spent = cycles.reduce((s, c) => s + c.spent, 0);
  return {
    decisions, followUps, depts,
    running: tasks.filter((t) => t.kind === 'running').length,
    workload: cycles.map((c) => c.tasks),
    fixes: fixes.length, finished: finished.length,
    merged: fixes.filter((t) => onMain.has(t.branch)).length, onGitHub: fixes.filter((t) => onGitHub.has(t.branch)).length,
    quality: of ? Math.round((100 * green) / of) : null, spent, budget: cycles.reduce((s, c) => s + c.cap, 0),
    perFix: finished.length ? spent / finished.length : null, cycles: cycles.length,
  };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function render(b, now = new Date()) {
  const n = b.decisions.length;
  const head = n ? `${say(n)} ${n === 1 ? 'decision needs' : 'decisions need'} you. The rest of the company is healthy.` : 'Nothing needs you. The company is healthy.';
  const lead = `${b.finished} of ${plural(b.fixes, 'fix is', 'fixes are')} finished and ${b.onGitHub} ${b.onGitHub === 1 ? 'is' : 'are'} on GitHub`
    + (b.perFix == null ? '.' : `, at about ${b.perFix.toFixed(1)}m tokens a fix.`)
    + (b.running ? ` ${plural(b.running, 'task is', 'tasks are')} in progress right now.` : '');
  const maxWork = Math.max(1, ...b.workload);
  const parked = b.fixes - b.finished;
  const stage = (label, v, note) => `<div class="stage"><div class="sv">${v}</div><div class="sl">${label}</div><div class="sb"><i style="--w:${b.fixes ? (100 * v) / b.fixes : 0}%"></i></div><p>${note}</p></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Daybook briefing</title>
  <link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
  :root{--ink:#15171C;--gr:#4A4F5A;--mu:#767B85;--hl:#E7E6E2;--wash:#F7F6F3;--brick:#A63D2A;--ochre:#8F5E10;--pine:#2E6A4C;--slate:#3E5C8A}
  *{box-sizing:border-box} body{margin:0;background:#fff;color:var(--ink);font:15px/1.6 "Schibsted Grotesk",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1120px;margin:0 auto;padding:0 40px 96px}
  header{display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:28px 0 0;color:var(--mu);font-size:13px}
  header b{color:var(--ink);font-weight:600;font-size:15px;letter-spacing:-.01em}
  .hero{padding:72px 0 56px;max-width:820px;animation:in .8s cubic-bezier(.2,.8,.2,1) both}
  .hero h1{font-size:clamp(34px,4.6vw,54px);line-height:1.06;letter-spacing:-.035em;font-weight:600;margin:0;text-wrap:balance}
  .hero p{font-size:19px;color:var(--gr);margin:22px 0 0;max-width:60ch;text-wrap:pretty}
  @keyframes in{from{opacity:0;transform:translateY(10px)}}
  .cols{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:64px;padding-bottom:64px}
  h2{font-size:15px;font-weight:600;margin:0 0 18px;letter-spacing:-.005em} h2 span{color:var(--mu);font-weight:400;margin-left:8px}
  .dec{display:grid;grid-template-columns:32px minmax(0,1fr);padding:22px 0;border-top:1px solid var(--hl)} .dec:last-child{border-bottom:1px solid var(--hl)}
  .dec .no{color:var(--mu);font-variant-numeric:tabular-nums;padding-top:2px}
  .dec h3{font-size:19px;font-weight:600;letter-spacing:-.015em;margin:0 0 4px;line-height:1.3}
  .dec p{margin:0;color:var(--gr);max-width:58ch}
  .ask{display:flex;align-items:center;gap:14px;margin-top:14px;flex-wrap:wrap}
  .ask strong{font-weight:500} .ask strong.urgent{color:var(--brick)}
  .cp{font:inherit;font-size:13px;color:var(--gr);background:none;border:0;border-bottom:1px solid var(--hl);padding:0 0 1px;cursor:pointer} .cp:hover{color:var(--ink);border-color:var(--ink)}
  .none{color:var(--gr);padding:22px 0;margin:0;border-top:1px solid var(--hl)}
  .row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;padding:18px 0;border-top:1px solid var(--hl)} .row:last-child{border-bottom:1px solid var(--hl)}
  .row span{color:var(--gr)} .row b{font-size:26px;font-weight:600;letter-spacing:-.03em;line-height:1;font-variant-numeric:tabular-nums;text-align:right}
  .row small{grid-column:1/-1;color:var(--mu);font-size:13px}
  .bars{display:flex;align-items:flex-end;gap:3px;height:26px;justify-self:end} .bars i{width:7px;background:#D5D3CC;border-radius:1px;height:var(--h)} .bars i:last-child{background:var(--ink)}
  .band{background:var(--wash);margin:0 -40px;padding:56px 40px}
  .pipe{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:40px}
  .stage .sv{font-size:44px;font-weight:600;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}
  .stage .sl{margin:8px 0 14px;font-weight:500}
  .sb{height:4px;background:#E4E2DC;border-radius:2px;overflow:hidden} .sb i{display:block;height:100%;width:var(--w);background:var(--pine);border-radius:2px;animation:grow 1.1s .3s cubic-bezier(.2,.8,.2,1) both}
  @keyframes grow{from{width:0}}
  .stage p{color:var(--mu);font-size:13px;margin:12px 0 0;max-width:34ch}
  .lower{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:64px;padding-top:64px}
  .dept{padding:16px 0;border-top:1px solid var(--hl)} .dept:last-child{border-bottom:1px solid var(--hl)}
  .dept b{font-weight:600} .dept p{margin:2px 0 0;color:var(--gr);font-size:14px}
  .fu{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 16px;padding:14px 0;border-top:1px solid var(--hl)} .fu:last-child{border-bottom:1px solid var(--hl)}
  .fu b{font-weight:500} .fu p{grid-column:1;margin:0;color:var(--mu);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sev{font-size:12px;font-weight:500;color:var(--ochre)} .sev.high{color:var(--brick)} .sev.low{color:var(--mu)}
  :focus-visible{outline:2px solid var(--slate);outline-offset:3px}
  @media (max-width:860px){.wrap{padding:0 20px 80px}.band{margin:0 -20px;padding:40px 20px}.cols,.lower{grid-template-columns:1fr;gap:48px}.pipe{grid-template-columns:1fr;gap:28px}.hero{padding:48px 0 40px}}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}}
  </style></head><body><div class="wrap">
  <header><b>Daybook</b><span>Briefing for ${esc(now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))}</span></header>
  <section class="hero"><h1>${esc(head)}</h1><p>${esc(lead)}</p></section>
  <div class="cols">
    <section><h2>Decisions for you</h2>
      ${b.decisions.map((d, i) => `<div class="dec"><span class="no">${i + 1}</span><div><h3>${esc(d.title)}</h3><p>${esc(d.problem)}.</p>
        <div class="ask"><strong${d.urgent ? ' class="urgent"' : ''}>${esc(d.ask)}</strong><button class="cp" data-c="${esc(d.instruction)}">Copy instruction for Claude</button></div></div></div>`).join('')
        || '<p class="none">Nothing is waiting for you.</p>'}
    </section>
    <section><h2>Health</h2>
      <div class="row"><span>Delivered</span><b>${b.finished}</b><small>Fixes finished across ${plural(b.cycles, 'work cycle', 'work cycles')}</small></div>
      <div class="row"><span>Quality</span><b>${b.quality == null ? 'None yet' : `${b.quality}%`}</b><small>Passed every check on the first attempt</small></div>
      <div class="row"><span>Spend</span><b>${b.spent.toFixed(1)}m</b><small>Tokens used, of ${b.budget}m budgeted${b.perFix == null ? '' : `. About ${b.perFix.toFixed(1)}m per finished fix`}</small></div>
      <div class="row"><span>Workload</span><span class="bars" role="img" aria-label="Tasks per cycle: ${b.workload.join(', ')}">${b.workload.map((w) => `<i style="--h:${Math.max(8, (100 * w) / maxWork)}%"></i>`).join('')}</span><small>Tasks per cycle, latest on the right</small></div>
    </section>
  </div>
  <section class="band"><h2>From fix to release</h2><div class="pipe">
    ${stage('Fixed and tested', b.finished, `Of ${plural(b.fixes, 'fix', 'fixes')} started. ${parked} ${parked === 1 ? 'is' : 'are'} parked or blocked.`)}
    ${stage('Merged into main', b.merged, 'Checked against the main branch history, not the board.')}
    ${stage('On GitHub', b.onGitHub, 'Pushed to origin. Deploys are not tracked yet.')}
  </div></section>
  <div class="lower">
    <section><h2>Departments</h2>
      ${b.depts.map((d) => `<div class="dept"><b>${esc(d.name)}</b><p>${plural(d.total, 'assignment', 'assignments')}. ${d.clean} closed clean${d.follow ? `, ${d.follow} with follow-ups` : ''}${d.wait ? `, ${d.wait} waiting on you` : ''}.</p></div>`).join('')}
    </section>
    <section><h2>Follow-ups<span>${b.followUps.length} open, none blocking</span></h2>
      ${b.followUps.map((f) => `<div class="fu"><b>${esc(f.title)}</b><span class="sev ${esc(f.severity)}">${esc(f.severity ? f.severity.charAt(0).toUpperCase() + f.severity.slice(1) : 'Open')}</span><p title="Reviewer note: ${esc(f.note)}">${esc(f.problem)}</p></div>`).join('')
        || '<p class="none">No open follow-ups.</p>'}
    </section>
  </div>
  </div>
  <script>
  document.addEventListener('click',e=>{const b=e.target.closest('.cp');if(!b)return;navigator.clipboard.writeText(b.dataset.c).then(()=>{b.textContent='Copied';setTimeout(()=>{b.textContent='Copy instruction for Claude';},1600);});});
  </script></body></html>`;
}

// The notebook lives on the company/notebook branch, checked out beside the main repository; fall back to this checkout's copy.
function defaultNotebook() {
  const here = resolve(import.meta.dirname, '..');
  let repo = here;
  try { repo = dirname(resolve(here, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: here, encoding: 'utf8' }).trim())); } catch { /* not a git checkout */ }
  const live = join(repo, '.worktrees', 'company-notebook', 'company');
  return existsSync(live) ? live : join(here, 'company');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = resolve(process.argv[2] || defaultNotebook());
  if (!existsSync(join(dir, 'board.md'))) {
    console.error(`no board.md in ${dir}`);
    process.exit(2);
  }
  createServer((req, res) => {
    if (new URL(req.url, 'http://localhost').pathname !== '/') { res.writeHead(404).end(); return; }
    try {
      const read = (f) => readFileSync(join(dir, f), 'utf8');
      const nb = readNotebook({ board: read('board.md'), scorecard: read('scorecard.md'), decisions: read('decisions.md') });
      const html = render(briefing(nb, { onMain: mergedBranches(dir, 'main'), onGitHub: mergedBranches(dir, 'origin/main') }));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(`Could not build the briefing: ${err.message}`);
    }
  }).listen(PORT, '127.0.0.1', () => console.log(`Daybook briefing: http://localhost:${PORT}  (notebook: ${dir})`));
}

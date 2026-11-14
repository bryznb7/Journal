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
    return {
      cycle: r.Cycle, tasks: parseInt(r.Tasks, 10) || 0, spent: +t[1] || 0, cap: +t[2] || 0, green: +g[1] || 0, of: +g[2] || 0,
      reverted: parseInt(r.Reverted, 10) || 0, overruled: parseInt(r.Overruled, 10) || 0,
    };
  });
  return { tasks, cycles, log };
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

// The latest cycle that ran fixes against the one before it: first-pass rate and tokens per task.
function trend(cycles) {
  const graded = cycles.filter((c) => c.of && c.tasks);
  if (graded.length < 2) return null;
  const pick = (c) => ({ name: c.cycle, quality: Math.round((100 * c.green) / c.of), perTask: c.spent / c.tasks });
  return { last: pick(graded.at(-1)), prev: pick(graded.at(-2)) };
}

// Everything the page shows, computed from the notebook and the sets of branches merged into main and origin/main.
export function briefing({ tasks, cycles, log = [] }, { onMain, onGitHub }) {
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
    fixes: fixes.length, finished: finished.length,
    merged: fixes.filter((t) => onMain.has(t.branch)).length, onGitHub: fixes.filter((t) => onGitHub.has(t.branch)).length,
    quality: of ? Math.round((100 * green) / of) : null, spent, budget: cycles.reduce((s, c) => s + c.cap, 0),
    perFix: finished.length ? spent / finished.length : null, cycles: cycles.length,
    // closed without the owner: finished tasks over all settled ones (running work is not settled yet)
    autonomy: { closed: tasks.filter((t) => t.kind === 'done' || t.kind === 'review').length, of: tasks.filter((t) => t.kind !== 'running').length },
    trust: { reverted: cycles.reduce((s, c) => s + c.reverted, 0), overruled: cycles.reduce((s, c) => s + c.overruled, 0) },
    trend: trend(cycles),
    approvals: log.filter((d) => /^Board/.test(d.Department)).slice(-5).reverse().map((d) => ({
      date: d.Date, what: d.Task,
      said: d.Department.match(/owner instruction "([^"]+)"/)?.[1] ?? d.Why.match(/Owner: "([^"]+)"/)?.[1] ?? '',
    })),
    byCycle: cycles.map((c) => ({ name: c.cycle.replace(/^\d{4}-\d{2}-\d{2}\s*/, '') || c.cycle.slice(5), spent: c.spent, cap: c.cap })),
  };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function render(b, now = new Date()) {
  const n = b.decisions.length, urgent = b.decisions.filter((d) => d.urgent).length;
  const head = n ? `${say(n)} ${n === 1 ? 'decision needs' : 'decisions need'} you. The rest of the company is healthy.` : 'Nothing needs you. The company is healthy.';
  const lead = `${b.finished} of ${plural(b.fixes, 'fix is', 'fixes are')} finished and ${b.onGitHub} ${b.onGitHub === 1 ? 'is' : 'are'} on GitHub`
    + (b.perFix == null ? '.' : `, at about ${b.perFix.toFixed(1)}m tokens a fix.`)
    + (b.running ? ` ${plural(b.running, 'task is', 'tasks are')} in progress right now.` : '');
  const pctDone = b.fixes ? b.finished / b.fixes : 0;
  const pctSpend = b.budget ? Math.min(1, b.spent / b.budget) : 0;
  const ring = (p, color) => `<svg class="ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="18" class="rt"/><circle cx="22" cy="22" r="18" class="rv" style="stroke:${color};--o:${(113.1 * (1 - p)).toFixed(1)}"/></svg>`;
  const maxCap = Math.max(1, ...b.byCycle.map((c) => Math.max(c.cap, c.spent)));
  const spendChart = b.byCycle.length ? `<div class="chart" role="img" aria-label="Tokens spent against the cap, per cycle: ${esc(b.byCycle.map((c) => `${c.name} ${c.spent}m of ${c.cap}m`).join('; '))}">
    ${b.byCycle.map((c, i) => `<div class="col" style="--i:${i}"><div class="bar"><i class="cap" style="height:${(100 * c.cap) / maxCap}%"></i><i class="use${c.cap && c.spent / c.cap > 0.9 ? ' hot' : ''}" style="--h:${(100 * c.spent) / maxCap}%"></i></div>
      <b>${c.spent.toFixed(1)}m</b><span title="${esc(c.name)}">${esc(c.name)}</span></div>`).join('')}</div>` : '<p class="empty">No cycles recorded yet.</p>';
  const step = (label, v, note) => `<li><div class="sh"><span>${label}</span><b>${v}</b></div><div class="meter"><i style="--w:${b.fixes ? (100 * v) / b.fixes : 0}%"></i></div><small>${note}</small></li>`;
  const KIND = { done: '#2F8A5B', review: '#C98A1B', decide: '#C2412D' };
  const day = (d) => { const x = new Date(`${d}T00:00:00`); return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
  // compares the shown (rounded) values, so "Up from 1.2m" never sits next to an unchanged-looking 1.2m
  const delta = (now, before, fmt, higherIsBetter) => {
    if (fmt(now) === fmt(before)) return '<em>Same as the cycle before</em>';
    const good = higherIsBetter ? now > before : now < before;
    return `<em class="${good ? 'up' : 'down'}">${now > before ? 'Up' : 'Down'} from ${fmt(before)} the cycle before</em>`;
  };
  const t = b.trend, pct = (v) => `${v}%`, mtok = (v) => `${v.toFixed(1)}m`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Daybook company</title>
  <link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
  :root{--page:#F3F4F6;--card:#FFFFFF;--line:#E5E7EB;--ink:#111318;--gr:#4B5160;--mu:#737985;--brand:#3B4BD8;--red:#B93A27;--redbg:#FCEDEA;--amber:#94640F;--ambg:#FBF3E2;--green:#2F8A5B}
  *{box-sizing:border-box} body{margin:0;background:var(--page);color:var(--ink);font:14px/1.55 "Schibsted Grotesk",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
  .app{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}
  nav{background:var(--card);border-right:1px solid var(--line);padding:22px 14px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:2px}
  .brand{display:flex;align-items:center;gap:10px;padding:0 10px 24px;font-weight:600;font-size:15px}
  .brand i{width:30px;height:30px;border-radius:9px;background:var(--ink);color:#fff;display:grid;place-items:center;font-style:normal;font-weight:700}
  nav a{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:8px;color:var(--gr);text-decoration:none;font-weight:500}
  nav a:hover,nav a.on{background:var(--page);color:var(--ink)}
  nav a em{font-style:normal;font-size:12px;font-weight:600;color:#fff;background:var(--red);border-radius:99px;padding:0 7px;line-height:18px}
  nav .foot{margin-top:auto;padding:12px 10px 0;border-top:1px solid var(--line);color:var(--mu);font-size:12px}
  main{padding:28px 36px 64px;max-width:1280px;width:100%}
  .top{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin-bottom:24px}
  .top h1{font-size:24px;font-weight:600;letter-spacing:-.02em;margin:0}
  .top p{margin:6px 0 0;color:var(--gr);max-width:68ch}
  .pill{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;font-weight:500;font-size:13px;border:1px solid var(--line);background:var(--card);border-radius:99px;padding:6px 12px}
  .pill i{width:8px;height:8px;border-radius:50%}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(196px,100%),1fr));gap:16px;margin-bottom:16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px}
  .kpi{padding:18px 20px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 12px}
  .kpi span{color:var(--gr);font-weight:500;grid-column:1} .kpi b{font-size:30px;font-weight:600;letter-spacing:-.03em;line-height:1.1;grid-column:1}
  .kpi b small{font-size:15px;color:var(--mu);font-weight:500;letter-spacing:0} .kpi small.sub{grid-column:1/-1;color:var(--mu);font-size:12.5px}
  .kpi .viz{grid-column:2;grid-row:1/3}
  .kpi.alert{border-color:#EFC5BC} .kpi.alert b{color:var(--red)}
  .ring{width:48px;height:48px;transform:rotate(-90deg);display:block} .rt{fill:none;stroke:#EEF0F3;stroke-width:5} .rv{fill:none;stroke-width:5;stroke-linecap:round;stroke-dasharray:113.1;stroke-dashoffset:var(--o);animation:draw 1.1s .2s cubic-bezier(.2,.8,.2,1) both}
  @keyframes draw{from{stroke-dashoffset:113.1}}
  .grid{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;margin-bottom:16px;align-items:start}
  .hd{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 12px;padding:16px 20px;border-bottom:1px solid var(--line)}
  .hd h2{font-size:15px;font-weight:600;margin:0} .hd>span{color:var(--mu);font-size:13px}
  .dec{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;padding:18px 20px;border-bottom:1px solid var(--line)} .dec:last-child{border-bottom:0}
  .tag{font-size:12px;font-weight:600;border-radius:6px;padding:2px 8px;white-space:nowrap;height:fit-content;margin-top:2px}
  .tag.u{color:var(--red);background:var(--redbg)} .tag.d{color:var(--amber);background:var(--ambg)}
  .dec h3{font-size:16px;font-weight:600;margin:0;letter-spacing:-.01em} .dec p{margin:3px 0 0;color:var(--gr)}
  .dec .act{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:12px;padding:10px 12px;border-radius:10px;background:var(--page)}
  .dec .act strong{font-weight:500} .dec .act strong.u{color:var(--red)}
  .btn{font:inherit;font-size:13px;font-weight:600;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:6px 12px;cursor:pointer;white-space:nowrap} .btn:hover{border-color:#C7CBD3}
  .empty{color:var(--mu);padding:18px 20px;margin:0}
  .steps{list-style:none;margin:0;padding:8px 20px 18px}
  .steps li{padding:12px 0;border-bottom:1px dashed var(--line)} .steps li:last-child{border-bottom:0}
  .steps .sh{display:flex;justify-content:space-between;align-items:baseline;font-weight:500} .steps .sh b{font-size:22px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
  .meter{height:6px;border-radius:99px;background:#EEF0F3;margin:8px 0 6px;overflow:hidden} .meter i{display:block;height:100%;width:var(--w);border-radius:99px;background:var(--green);animation:grow 1s .3s cubic-bezier(.2,.8,.2,1) both}
  @keyframes grow{from{width:0}}
  .steps small{color:var(--mu);font-size:12.5px}
  .chart{display:flex;gap:14px;align-items:flex-end;padding:22px 20px 16px;overflow-x:auto}
  .col{flex:1;min-width:64px;display:grid;justify-items:center;gap:6px;text-align:center}
  .col .bar{position:relative;width:100%;max-width:56px;height:168px;display:flex;align-items:flex-end;justify-content:center}
  .col .cap{position:absolute;bottom:0;left:0;right:0;border:1.5px dashed #CDD1D9;border-bottom:0;border-radius:6px 6px 0 0}
  .col .use{position:relative;width:62%;height:var(--h);background:var(--brand);border-radius:5px 5px 0 0;animation:rise .9s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(.15s + var(--i) * 70ms)}
  .col .use.hot{background:#C98A1B}
  @keyframes rise{from{height:0}}
  .col b{font-size:13px;font-weight:600} .col span{font-size:12px;color:var(--mu);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .legend{display:flex;gap:16px;color:var(--mu);font-size:12.5px} .legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
  .dept{padding:16px 20px;border-bottom:1px solid var(--line)} .dept:last-child{border-bottom:0}
  .dept .sh{display:flex;justify-content:space-between;font-weight:600} .dept .sh span{color:var(--mu);font-weight:400}
  .stack{display:flex;gap:2px;height:8px;border-radius:99px;overflow:hidden;background:#EEF0F3;margin:10px 0 8px} .stack i{width:var(--w);animation:grow 1s .3s cubic-bezier(.2,.8,.2,1) both}
  .dept small{color:var(--mu);font-size:12.5px}
  table{width:100%;border-collapse:collapse} th{text-align:left;font-size:12px;font-weight:600;color:var(--mu);padding:10px 20px;border-bottom:1px solid var(--line);background:#FAFAFB}
  td{padding:13px 20px;border-bottom:1px solid var(--line);vertical-align:top} tr:last-child td{border-bottom:0}
  td b{font-weight:600} td.m{color:var(--gr)} .sev{font-size:12px;font-weight:600;border-radius:6px;padding:2px 8px;color:var(--amber);background:var(--ambg)} .sev.high{color:var(--red);background:var(--redbg)} .sev.low{color:var(--gr);background:var(--page)}
  .tr{padding:14px 20px;border-bottom:1px solid var(--line)} .tr:last-child{border-bottom:0}
  .tr div{display:flex;justify-content:space-between;align-items:baseline;gap:12px} .tr span{color:var(--gr)} .tr b{font-size:20px;font-weight:600}
  .tr small,.tr em{display:block;font-style:normal;font-size:12.5px;color:var(--mu);margin-top:2px} .tr em.up{color:var(--green)} .tr em.down{color:var(--amber)}
  .audit{list-style:none;margin:0;padding:6px 20px 12px} .audit li{display:grid;grid-template-columns:64px minmax(0,1fr);gap:12px;padding:10px 0;border-bottom:1px solid var(--line)} .audit li:last-child{border-bottom:0}
  .audit time{color:var(--mu);font-size:13px;padding-top:1px} .audit b{font-weight:600} .audit p{margin:2px 0 0;color:var(--gr);font-size:13px}
  section[id]{scroll-margin-top:20px}
  :focus-visible{outline:2px solid var(--brand);outline-offset:2px}
  @media (max-width:1100px){.grid{grid-template-columns:minmax(0,1fr)}}
  @media (max-width:860px){.app{grid-template-columns:minmax(0,1fr)}nav{min-width:0;position:sticky;z-index:5;height:auto;flex-direction:row;align-items:center;gap:4px;padding:10px 16px;overflow-x:auto;border-right:0;border-bottom:1px solid var(--line)}
    .brand{padding:0 10px 0 0;white-space:nowrap}nav a{white-space:nowrap}nav .foot{display:none}main{padding:20px 16px 48px}.top{flex-direction:column;gap:12px}.hide{display:none}}
  @media (max-width:520px){.brand span{display:none}}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}}
  </style></head><body><div class="app">
  <nav aria-label="Sections">
    <div class="brand"><i>D</i><span>Daybook company</span></div>
    <a href="#overview" class="on">Overview</a>
    <a href="#decisions">Decisions${n ? `<em>${n}</em>` : ''}</a>
    <a href="#delivery">Delivery</a>
    <a href="#spend">Spend</a>
    <a href="#trust">Trust</a>
    <a href="#follow-ups">Follow-ups</a>
    <div class="foot">Read from the CEO notebook and git at ${esc(now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}</div>
  </nav>
  <main id="overview">
  <div class="top"><div><h1>${esc(head)}</h1><p>${esc(lead)}</p></div>
    <span class="pill"><i style="background:${n ? 'var(--red)' : 'var(--green)'}"></i>${esc(now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))}</span></div>
  <div class="kpis">
    <div class="card kpi${n ? ' alert' : ''}"><span>Waiting for you</span><b>${n}</b><small class="sub">${urgent ? `${urgent} urgent, already merged` : n ? 'Nothing urgent' : 'All clear'}</small></div>
    <div class="card kpi"><span>Autonomy</span><b>${b.autonomy.of ? Math.round((100 * b.autonomy.closed) / b.autonomy.of) : 0}%</b><div class="viz">${ring(b.autonomy.of ? b.autonomy.closed / b.autonomy.of : 0, '#5B6475')}</div><small class="sub">${b.autonomy.closed} of ${plural(b.autonomy.of, 'task', 'tasks')} closed without you</small></div>
    <div class="card kpi"><span>Delivered</span><b>${b.finished}<small> of ${b.fixes}</small></b><div class="viz">${ring(pctDone, 'var(--green)')}</div><small class="sub">Fixes finished and tested</small></div>
    <div class="card kpi"><span>Quality</span><b>${b.quality == null ? 'None yet' : `${b.quality}%`}</b><div class="viz">${ring((b.quality ?? 0) / 100, 'var(--brand)')}</div><small class="sub">Passed every check first time</small></div>
    <div class="card kpi"><span>Spend</span><b>${b.spent.toFixed(1)}m</b><div class="viz">${ring(pctSpend, '#C98A1B')}</div><small class="sub">Of ${b.budget}m budgeted${b.perFix == null ? '' : `, about ${b.perFix.toFixed(1)}m per fix`}</small></div>
  </div>
  <div class="grid">
    <section class="card" id="decisions"><div class="hd"><h2>Decisions for you</h2><span>${n ? 'Most urgent first' : ''}</span></div>
      ${b.decisions.map((d) => `<div class="dec"><span class="tag ${d.urgent ? 'u' : 'd'}">${d.urgent ? 'Urgent' : 'Decide'}</span><div><h3>${esc(d.title)}</h3><p>${esc(d.problem)}.</p>
        <div class="act"><strong${d.urgent ? ' class="u"' : ''}>${esc(d.ask)}</strong><button class="btn" data-c="${esc(d.instruction)}">Copy instruction</button></div></div></div>`).join('')
        || '<p class="empty">Nothing is waiting for you.</p>'}
    </section>
    <section class="card" id="delivery"><div class="hd"><h2>From fix to release</h2></div><ol class="steps">
      ${step('Fixed and tested', b.finished, `${b.fixes - b.finished} of ${b.fixes} parked or blocked`)}
      ${step('Merged into main', b.merged, 'From the main branch history')}
      ${step('On GitHub', b.onGitHub, 'Pushed to origin. Deploys are not tracked yet')}
    </ol></section>
  </div>
  <div class="grid">
    <section class="card" id="spend"><div class="hd"><h2>Spend per cycle</h2><span class="legend"><span><i style="background:var(--brand)"></i>Used</span><span><i style="background:#C98A1B"></i>Over 90% of cap</span><span><i style="border:1.5px dashed #CDD1D9"></i>Cap</span></span></div>${spendChart}</section>
    <section class="card"><div class="hd"><h2>Departments</h2></div>
      ${b.depts.map((d) => `<div class="dept"><div class="sh">${esc(d.name)}<span>${plural(d.total, 'assignment', 'assignments')}</span></div>
        <div class="stack">${[['done', d.clean], ['review', d.follow], ['decide', d.wait]].filter(([, v]) => v).map(([k, v]) => `<i style="--w:${(100 * v) / d.total}%;background:${KIND[k]}"></i>`).join('')}</div>
        <small>${d.clean} closed clean${d.follow ? `, ${d.follow} with follow-ups` : ''}${d.wait ? `, ${d.wait} waiting on you` : ''}</small></div>`).join('') || '<p class="empty">No assignments yet.</p>'}
    </section>
  </div>
  <div class="grid">
    <section class="card" id="approvals"><div class="hd"><h2>Your recent approvals</h2><span>From the decision log</span></div>
      ${b.approvals.length ? `<ol class="audit">${b.approvals.map((a) => `<li><time datetime="${esc(a.date)}">${esc(day(a.date))}</time><div><b>${esc(title(a.what))}</b>${a.said ? `<p>You said “${esc(a.said)}”</p>` : ''}</div></li>`).join('')}</ol>`
        : '<p class="empty">No board actions recorded yet.</p>'}
    </section>
    <section class="card" id="trust"><div class="hd"><h2>Trust and trend</h2></div>
      <div class="tr"><div><span>Changes you reverted</span><b>${b.trust.reverted}</b></div><small>Across ${plural(b.cycles, 'cycle', 'cycles')}</small></div>
      <div class="tr"><div><span>CEO decisions you overruled</span><b>${b.trust.overruled}</b></div><small>${b.trust.reverted + b.trust.overruled ? 'Worth a look before giving the company more autonomy' : 'None so far'}</small></div>
      ${t ? `<div class="tr"><div><span>First pass, latest cycle</span><b>${pct(t.last.quality)}</b></div>${delta(t.last.quality, t.prev.quality, pct, true)}</div>
      <div class="tr"><div><span>Tokens per task, latest cycle</span><b>${mtok(t.last.perTask)}</b></div>${delta(t.last.perTask, t.prev.perTask, mtok, false)}</div>`
        : '<p class="empty">A trend appears after two cycles of fixes.</p>'}
    </section>
  </div>
  <section class="card" id="follow-ups"><div class="hd"><h2>Follow-ups</h2><span>${b.followUps.length} open, none blocking</span></div>
    ${b.followUps.length ? `<table><thead><tr><th>Item</th><th>Severity</th><th class="hide">What was fixed</th></tr></thead><tbody>
      ${b.followUps.map((f) => `<tr><td><b>${esc(f.title)}</b></td><td><span class="sev ${esc(f.severity)}">${esc(f.severity ? f.severity.charAt(0).toUpperCase() + f.severity.slice(1) : 'Open')}</span></td><td class="m hide" title="Reviewer note: ${esc(f.note)}">${esc(f.problem)}</td></tr>`).join('')}
    </tbody></table>` : '<p class="empty">No open follow-ups.</p>'}
  </section>
  </main></div>
  <script>
  document.addEventListener('click',e=>{const b=e.target.closest('.btn[data-c]');if(!b)return;navigator.clipboard.writeText(b.dataset.c).then(()=>{b.textContent='Copied';setTimeout(()=>{b.textContent='Copy instruction';},1600);});});
  const links=[...document.querySelectorAll('nav a')];
  addEventListener('scroll',()=>{let cur=links[0];for(const a of links){const s=document.querySelector(a.getAttribute('href'));if(s&&s.getBoundingClientRect().top<120)cur=a;}links.forEach(a=>a.classList.toggle('on',a===cur));},{passive:true});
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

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
    const held = HOLD.test(t.step), redesign = /redesign/i.test(t.step), waiting = t.status === 'waiting for owner';
    const ask = urgent ? 'It was merged before your review. Check it before the next deploy.'
      : held ? 'Review it before it is merged.'
      : redesign ? 'Choose a new approach, or drop it.'
      : waiting ? 'Give the go-ahead, or stop it.' : 'Unblock it, or drop it.';
    const status = urgent ? 'Merged before your review' : held ? 'Held for your review' : redesign ? 'Needs a new approach' : waiting ? 'Waiting for you' : 'Blocked';
    // the two choices the ask names, each as the command the owner pastes into Claude
    const verbs = urgent ? ['review', 'revert'] : held ? ['review', 'drop'] : redesign ? ['redesign', 'drop'] : waiting ? ['approve', 'stop'] : ['unblock', 'drop'];
    return {
      task: t.task, title: title(t.task), problem: problem(t), ask, urgent, status,
      where: onGitHub.has(t.branch) ? 'On main and on GitHub' : onMain.has(t.branch) ? 'On main, not pushed' : 'Not merged',
      evidence: t.step.replace(/;?\s*wf_[\w-]+/g, '').trim(),
      commands: verbs.map((verb) => ({ verb, command: `/daybook-company ${verb} ${t.task}` })),
    };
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
  const trust = { reverted: cycles.reduce((s, c) => s + c.reverted, 0), overruled: cycles.reduce((s, c) => s + c.overruled, 0) };
  // "healthy" is earned, not printed: anything here replaces it in the headline
  const last = cycles.at(-1), high = followUps.filter((f) => f.severity === 'high').length;
  const health = [
    last?.cap && last.spent / last.cap > 0.9 ? `the latest cycle used ${Math.round((100 * last.spent) / last.cap)}% of its cap` : '',
    trust.reverted ? `${plural(trust.reverted, 'change was', 'changes were')} reverted` : '',
    trust.overruled ? `${plural(trust.overruled, 'CEO decision was', 'CEO decisions were')} overruled` : '',
    high ? `${plural(high, 'follow-up is', 'follow-ups are')} high severity` : '',
  ].filter(Boolean);
  return {
    health, high,
    decisions, followUps, depts,
    running: tasks.filter((t) => t.kind === 'running').length,
    fixes: fixes.length, finished: finished.length,
    merged: fixes.filter((t) => onMain.has(t.branch)).length, onGitHub: fixes.filter((t) => onGitHub.has(t.branch)).length,
    quality: of ? Math.round((100 * green) / of) : null, spent, budget: cycles.reduce((s, c) => s + c.cap, 0),
    perFix: finished.length ? spent / finished.length : null, cycles: cycles.length,
    // closed without the owner: finished tasks over all settled ones (running work is not settled yet)
    autonomy: { closed: tasks.filter((t) => t.kind === 'done' || t.kind === 'review').length, of: tasks.filter((t) => t.kind !== 'running').length },
    trust,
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
  const n = b.decisions.length;
  const head = n ? `${say(n)} ${n === 1 ? 'motion' : 'motions'} for the board.` : 'No motions for the board.';
  // a scoped claim, not "healthy": health issues are named when the data shows any
  const lead = (b.health.length ? `Worth a look: ${b.health.join('; ')}. ` : 'Everything else ran without you: ')
    + `${b.autonomy.closed} of ${plural(b.autonomy.of, 'task', 'tasks')} closed on their own, and ${b.onGitHub} of ${plural(b.finished, 'finished fix is', 'finished fixes are')} on GitHub.`
    + (b.running ? ` ${plural(b.running, 'task is', 'tasks are')} in progress right now.` : '');
  const pct = (a, z) => (z ? Math.round((100 * a) / z) : 0);
  const day = (d) => { const x = new Date(`${d}T00:00:00`); return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
  const delta = (now2, before, fmt, higherIsBetter) => {
    if (fmt(now2) === fmt(before)) return '<small>Same as the cycle before</small>';
    const good = higherIsBetter ? now2 > before : now2 < before;
    return `<small class="${good ? 'good' : 'worse'}">${now2 > before ? 'Up' : 'Down'} from ${fmt(before)} the cycle before</small>`;
  };
  const t = b.trend, pc = (v) => `${v}%`, mt = (v) => `${v.toFixed(1)}m`;
  const station = (label, v, cls = '') => `<li class="stn ${cls}"><i aria-hidden="true"></i><b>${v}</b><span>${label}</span></li>`;
  const KIND = { done: 'var(--pine)', review: 'var(--slate)', decide: 'var(--red)' };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Daybook company</title>
  <link rel="preload" href="/fonts/public-sans.woff2" as="font" type="font/woff2" crossorigin>
  <style>
  @font-face{font-family:"Public Sans";src:url(/fonts/public-sans.woff2) format("woff2");font-weight:100 900;font-display:swap}
  @font-face{font-family:"JetBrains Mono";src:url(/fonts/jetbrains-mono.woff2) format("woff2");font-weight:100 800;font-display:swap}
  :root{--book:#1E3A34;--book-tx:#C9D9D1;--ground:#F1F4F2;--sheet:#FFFFFF;--ink:#17201D;--gr:#44504B;--mu:#58635E;--line:#DAE2DE;--rule:#7C8983;
    --red:#B4372A;--redbg:#FBECE9;--brass:#7F5910;--brass-mark:#B7841F;--brassbg:#F7EFDC;--pine:#2B6E48;--slate:#2F6F9F;--slate-soft:#C6D6E4}
  *{box-sizing:border-box} html{scroll-padding-top:76px}
  body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.55 "Public Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
  ::selection{background:#CFE3D8;color:var(--ink)}
  a{color:inherit} :focus-visible{outline:2px solid var(--slate);outline-offset:2px;border-radius:4px}
  .bar{position:sticky;top:0;z-index:5;background:var(--book);color:var(--book-tx);display:flex;align-items:center;gap:36px;padding:0 32px;height:60px}
  .bar b{color:#fff;font-weight:700;white-space:nowrap}
  .tabs{display:flex;height:100%;gap:2px;margin:0;padding:0;list-style:none}
  .tabs a{display:flex;align-items:center;height:100%;padding:0 14px;text-decoration:none;font-weight:500;color:var(--book-tx);border-bottom:3px solid transparent;white-space:nowrap}
  .tabs a:hover{color:#fff} .tabs a[aria-current]{color:#fff;border-bottom-color:#E0B54A}
  .tabs em{font-style:normal;background:var(--red);color:#fff;font-size:12.5px;font-weight:700;border-radius:9px;padding:0 7px;margin-left:8px;line-height:18px}
  .meta{margin-left:auto;font-size:12.5px;text-align:right}
  main{max-width:1320px;margin:0 auto;padding:28px 32px 64px;display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:24px 28px;
    grid-template-areas:"agenda reports" "minutes reports" "follow follow";grid-template-rows:auto 1fr auto}
  #agenda{grid-area:agenda} #reports{grid-area:reports} #minutes{grid-area:minutes;align-self:start} #follow-ups{grid-area:follow}
  h1{font-size:28px;line-height:1.15;font-weight:700;letter-spacing:-.02em;margin:0 0 6px}
  h2{font-size:15px;font-weight:700;margin:0 0 10px}
  .lede{color:var(--gr);margin:0 0 20px;max-width:72ch}
  .sheet{background:var(--sheet);border:1px solid var(--line);border-radius:10px}
  .agenda{list-style:none;margin:0;padding:0}
  .motion{display:grid;grid-template-columns:40px minmax(0,1fr);gap:0 12px;padding:20px 24px;border-top:1px solid var(--line)} .motion:first-child{border-top:0}
  .no{display:flex;gap:8px;align-items:flex-start;font-weight:700;color:var(--mu);padding-top:1px}
  .mk{width:12px;height:12px;border-radius:50%;margin-top:5px;flex:none} .mk.held{border:3px solid var(--red);background:#fff} .mk.open{background:var(--brass-mark)}
  .mt{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap} .mt h2{margin:0}
  .chip{font-size:12.5px;font-weight:600;border-radius:5px;padding:2px 8px} .chip.held{color:var(--red);background:var(--redbg)} .chip.open{color:var(--brass);background:var(--brassbg)}
  .motion p{margin:4px 0 0;color:var(--gr)}
  details{margin-top:10px;border-radius:8px;background:var(--ground)}
  summary{cursor:pointer;padding:8px 12px;font-size:12.5px;font-weight:600;color:var(--gr);list-style:none;display:flex;align-items:center;gap:8px}
  summary::-webkit-details-marker{display:none}
  summary:before{content:"";width:6px;height:6px;border-right:2px solid var(--gr);border-bottom:2px solid var(--gr);transform:rotate(-45deg);transition:transform .2s cubic-bezier(.16,1,.3,1)}
  details[open] summary:before{transform:rotate(45deg)}
  details p{margin:0!important;padding:0 12px 10px;font-size:12.5px}
  .ask{color:var(--ink)!important;font-weight:600;margin-top:14px!important} .ask.urgent{color:var(--red)!important}
  .cmds{display:flex;flex-direction:column;gap:8px;margin-top:10px}
  .cmd{display:flex;align-items:center;gap:12px;justify-content:space-between;border:1px solid var(--line);border-radius:8px;padding:6px 6px 6px 12px;max-width:560px}
  .cmd code{font:12.5px "JetBrains Mono",ui-monospace,monospace;color:var(--gr);overflow-wrap:anywhere}
  .cmd button{font:inherit;font-size:12.5px;font-weight:600;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;background:var(--ground);color:var(--ink);flex:none}
  .cmd.pri button{background:var(--book);color:#fff} .cmd button:hover{filter:brightness(.95)} .cmd.pri button:hover{background:#28493F}
  .empty{color:var(--gr);padding:20px 24px;margin:0}
  .reports{display:grid;gap:16px;align-content:start}
  .rep{padding:16px 18px} .rep h2{display:flex;justify-content:space-between;align-items:baseline;gap:8px} .rep h2 span{font-weight:400;color:var(--mu);font-size:12.5px}
  .line{list-style:none;margin:8px 0 4px;padding:0;display:grid;grid-template-columns:repeat(4,1fr);position:relative}
  .line:before{content:"";position:absolute;left:12.5%;right:37.5%;top:9px;height:3px;background:var(--pine);transform-origin:left;animation:draw 1s .2s cubic-bezier(.16,1,.3,1) both}
  .line:after{content:"";position:absolute;left:62.5%;right:12.5%;top:9px;border-top:3px dashed var(--rule)}
  @keyframes draw{from{transform:scaleX(0)}}
  .stn{text-align:center;position:relative;z-index:1;font-size:12.5px;color:var(--gr)} .stn i{display:block;width:20px;height:20px;border-radius:50%;background:#fff;border:3px solid var(--pine);margin:0 auto 6px}
  .stn b{display:block;font-size:15px;color:var(--ink)} .stn.off i{border-style:dashed;border-color:var(--rule)} .stn.off b{color:var(--mu)}
  .note{font-size:12.5px;color:var(--mu);margin:8px 0 0}
  .row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:2px 12px;padding:8px 0;border-top:1px solid var(--line)} .row:first-of-type{border-top:0}
  .row>span{color:var(--gr)} .row b{font-weight:700;text-align:right} .row small{grid-column:1/-1;font-size:12.5px;color:var(--mu)} .row small.good{color:var(--pine)} .row small.worse{color:var(--gr)}
  .meter{height:6px;border-radius:3px;background:#E3E9E6;margin:2px 0 12px;overflow:hidden} .meter i{display:block;height:100%;background:var(--slate)}
  .ledger{list-style:none;margin:0;padding:0} .ledger li{display:grid;grid-template-columns:minmax(0,1fr) 72px auto;gap:12px;align-items:center;padding:6px 0;border-top:1px solid var(--line);font-size:12.5px}
  .ledger span{color:var(--gr);overflow-wrap:anywhere} .ledger b{font-weight:600;text-align:right;white-space:nowrap}
  .ledger .use{display:block;height:4px;border-radius:2px;background:#E3E9E6;overflow:hidden} .ledger .use i{display:block;height:100%;background:var(--slate)}
  .ledger small{display:block;font-size:12.5px;color:var(--ink);font-weight:600}
  .dept{padding:10px 0;border-top:1px solid var(--line)} .dept:first-of-type{border-top:0}
  .dept div{display:flex;justify-content:space-between;font-weight:600} .dept div span{font-weight:400;color:var(--mu);font-size:12.5px}
  .stack{display:flex;gap:2px;height:6px;border-radius:3px;overflow:hidden;background:#E3E9E6;margin:8px 0 6px} .dept small{font-size:12.5px;color:var(--gr)}
  .minutes{list-style:none;margin:0;padding:4px 24px 8px}
  .min{display:grid;grid-template-columns:64px 16px minmax(0,1fr);gap:10px;align-items:baseline;padding:10px 0;border-top:1px solid var(--line)} .min:first-child{border-top:0}
  .min time{color:var(--mu);font-size:12.5px} .min s{display:block;width:14px;height:2px;background:var(--pine);margin-top:10px} .min span{color:var(--gr)} .min b{font-weight:600;color:var(--ink)}
  .sec-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:16px 24px 0} .sec-h span{color:var(--mu);font-size:12.5px}
  .fu{list-style:none;margin:0;padding:6px 24px 10px}
  .fu li{display:grid;grid-template-columns:minmax(180px,260px) minmax(0,1fr) auto;gap:4px 20px;padding:12px 0;border-top:1px solid var(--line)} .fu li:first-child{border-top:0}
  .fu b{font-weight:600} .fu p{margin:0;color:var(--ink)} .fu p small{display:block;color:var(--mu);font-size:12.5px;margin-top:2px}
  .sev{font-size:12.5px;font-weight:600;border-radius:5px;padding:2px 8px;height:fit-content;color:var(--gr);background:var(--ground)} .sev.high{color:var(--red);background:var(--redbg)}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  @media (max-width:1060px){main{grid-template-columns:minmax(0,1fr);grid-template-areas:"agenda" "reports" "minutes" "follow"}}
  .bar{scrollbar-width:none} .bar::-webkit-scrollbar{display:none}
  @media (max-width:520px){.bar>b{display:none}.bar{padding:0 8px!important}.tabs{gap:0}.tabs a{padding:0 8px;font-size:14px}.tabs em{margin-left:5px}}
  @media (max-width:360px){.tabs a{padding:0 6px;font-size:13px}}
  @media (max-width:720px){.bar{gap:16px;padding:0 16px;overflow-x:auto}.meta{display:none}main{padding:20px 16px 48px}
    .motion{padding:16px;grid-template-columns:32px minmax(0,1fr)}.cmd{flex-wrap:wrap}.fu li{grid-template-columns:minmax(0,1fr) auto}.fu li p{grid-column:1/-1}
    .minutes,.fu{padding-left:16px;padding-right:16px}.sec-h{padding:16px 16px 0}}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}}
  </style></head><body>
  <header class="bar"><b>Daybook company</b>
    <nav aria-label="Sections"><ul class="tabs">
      <li><a href="#agenda" aria-current="true">Agenda${n ? `<em aria-label="${n} waiting">${n}</em>` : ''}</a></li>
      <li><a href="#reports">Reports</a></li><li><a href="#minutes">Minutes</a></li><li><a href="#follow-ups">Follow-ups</a></li>
    </ul></nav>
    <span class="meta">Board meeting for ${esc(now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))}, read from the notebook and git at ${esc(now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}</span>
  </header>
  <main>
  <section id="agenda" aria-labelledby="agenda-h">
    <h1 id="agenda-h">${esc(head)}</h1>
    <p class="lede">${esc(lead)}</p>
    ${n ? `<ol class="agenda sheet">${b.decisions.map((d, i) => `<li class="motion" id="motion-${i + 1}">
      <span class="no"><i class="mk ${d.urgent ? 'held' : 'open'}" aria-hidden="true"></i>${i + 1}</span>
      <div><div class="mt"><h2>${esc(d.title)}</h2><span class="chip ${d.urgent ? 'held' : 'open'}">${esc(d.status)}</span></div>
      <p>${esc(d.problem)}.</p>
      <details><summary>Evidence</summary><p>${esc(d.where)}. ${esc(d.evidence)}</p></details>
      <p class="ask${d.urgent ? ' urgent' : ''}">${esc(d.ask)}</p>
      <div class="cmds">${d.commands.map((c, j) => `<div class="cmd${j ? '' : ' pri'}"><code>${esc(c.command)}</code><button type="button" data-c="${esc(c.command)}" aria-label="Copy the ${esc(c.verb)} command for ${esc(d.task)}">Copy</button></div>`).join('')}</div>
      </div></li>`).join('')}</ol>` : '<p class="empty sheet">Nothing is waiting for the board. The company is working on its own.</p>'}
  </section>

  <aside id="reports" class="reports" aria-label="Standing reports">
    <section class="rep sheet"><h2>Release line<span>checked against git</span></h2>
      <ol class="line" aria-label="${b.finished} fixed, ${b.merged} merged into main, ${b.onGitHub} on GitHub, deploys not tracked">
        ${station('Fixed', b.finished)}${station('Merged', b.merged)}${station('GitHub', b.onGitHub)}${station('Deployed', '?', 'off')}
      </ol>
      <p class="note">${plural(b.fixes - b.finished, 'fix is', 'fixes are')} parked or blocked. Deploys are not tracked yet.</p>
    </section>
    <section class="rep sheet"><h2>Spend<span>weighted tokens</span></h2>
      <div class="row"><span>Used of budget</span><b>${mt(b.spent)} of ${b.budget}m</b></div>
      <div class="meter"><i style="width:${Math.min(100, pct(b.spent, b.budget))}%"></i></div>
      ${b.byCycle.length ? `<ol class="ledger">${b.byCycle.slice(-4).map((c) => `<li><span>${esc(c.name)}${c.cap && c.spent / c.cap > 0.9 ? `<small>Used ${pct(c.spent, c.cap)}% of its cap</small>` : ''}</span>
        <i class="use" aria-hidden="true"><i style="width:${Math.min(100, pct(c.spent, c.cap))}%"></i></i><b>${mt(c.spent)} of ${c.cap}m</b></li>`).join('')}</ol>
      ${b.byCycle.length > 4 ? `<p class="note">Latest four cycles shown, ${plural(b.byCycle.length - 4, 'earlier one', 'earlier ones')} counted in the total.</p>` : ''}` : '<p class="note">No cycles recorded yet.</p>'}
      ${b.perFix == null ? '' : `<p class="note">About ${mt(b.perFix)} tokens per finished fix.</p>`}
    </section>
    <section class="rep sheet"><h2>Trust<span>earned autonomy</span></h2>
      <div class="row"><span>Closed without you</span><b>${pct(b.autonomy.closed, b.autonomy.of)}%</b></div>
      <div class="row"><span>Passed every check first time</span><b>${b.quality == null ? 'None yet' : `${b.quality}%`}</b></div>
      ${t ? `<div class="row"><span>First pass, latest cycle</span><b>${pc(t.last.quality)}</b>${delta(t.last.quality, t.prev.quality, pc, true)}</div>
      <div class="row"><span>Tokens per task, latest cycle</span><b>${mt(t.last.perTask)}</b>${delta(t.last.perTask, t.prev.perTask, mt, false)}</div>` : ''}
      <div class="row"><span>Changes you reverted</span><b>${b.trust.reverted}</b></div>
      <div class="row"><span>CEO decisions you overruled</span><b>${b.trust.overruled}</b></div>
    </section>
    <section class="rep sheet"><h2>Departments</h2>
      ${b.depts.map((d) => `<div class="dept"><div>${esc(d.name)}<span>${plural(d.total, 'assignment', 'assignments')}</span></div>
        <div class="stack" aria-hidden="true">${[['done', d.clean], ['review', d.follow], ['decide', d.wait]].filter(([, v]) => v).map(([k, v]) => `<i style="width:${(100 * v) / d.total}%;background:${KIND[k]}"></i>`).join('')}</div>
        <small>${d.clean} closed clean${d.follow ? `, ${d.follow} with follow-ups` : ''}${d.wait ? `, ${d.wait} waiting on you` : ''}</small></div>`).join('') || '<p class="note">No assignments yet.</p>'}
    </section>
  </aside>

  <section id="minutes" class="sheet" aria-labelledby="minutes-h">
    <div class="sec-h"><h2 id="minutes-h">Minutes</h2><span>Your recent board actions</span></div>
    ${b.approvals.length ? `<ol class="minutes">${b.approvals.map((a) => `<li class="min"><time datetime="${esc(a.date)}">${esc(day(a.date))}</time><s aria-hidden="true"></s><span><b>${esc(title(a.what))}.</b>${a.said ? ` You said “${esc(a.said)}”.` : ''}</span></li>`).join('')}</ol>`
      : '<p class="empty">No board actions recorded yet.</p>'}
  </section>

  <section id="follow-ups" class="sheet" aria-labelledby="fu-h">
    <div class="sec-h"><h2 id="fu-h">Follow-ups</h2><span>${b.followUps.length} open${b.followUps.length ? (b.high ? `, ${b.high} high severity` : ', none high severity') : ''}</span></div>
    ${b.followUps.length ? `<ul class="fu">${b.followUps.map((f) => `<li><b>${esc(f.title)}</b><p>${esc(f.note.charAt(0).toUpperCase() + f.note.slice(1))}<small>Original fix: ${esc(f.problem)}</small></p><span class="sev ${esc(f.severity)}">${esc(f.severity ? f.severity.charAt(0).toUpperCase() + f.severity.slice(1) : 'Open')}</span></li>`).join('')}</ul>`
      : '<p class="empty">No open follow-ups.</p>'}
  </section>
  </main>
  <p id="say" class="sr" aria-live="polite"></p>
  <script>
  const say=document.getElementById('say');
  document.addEventListener('click',e=>{const b=e.target.closest('button[data-c]');if(!b)return;
    navigator.clipboard.writeText(b.dataset.c).then(()=>{b.textContent='Copied';say.textContent='Copied: '+b.dataset.c;},
      ()=>{b.textContent='Copy failed';say.textContent='Copy failed. Select the command text and copy it yourself.';})
    .finally(()=>setTimeout(()=>{b.textContent='Copy';},2000));});
  const tabs=[...document.querySelectorAll('.tabs a')],secs=tabs.map(a=>document.querySelector(a.getAttribute('href'))),bar=document.querySelector('.bar');
  let shown=-1;
  // scrollIntoView on a link inside the sticky bar would scroll the page itself, so only the bar's own strip moves
  const show=(i)=>{if(i===shown)return;shown=i;tabs.forEach((a,j)=>j===i?a.setAttribute('aria-current','true'):a.removeAttribute('aria-current'));
    if(bar.scrollWidth>bar.clientWidth)bar.scrollTo({left:i?Math.max(0,tabs[i].offsetLeft-16):0});};
  const mark=()=>{let cur=0;const atEnd=innerHeight+scrollY>=document.documentElement.scrollHeight-4;
    let best=-Infinity;secs.forEach((s,i)=>{const y=s?s.getBoundingClientRect().top:Infinity;if(y<innerHeight*0.35&&y>best+1){best=y;cur=i;}});if(atEnd&&scrollY>0)cur=secs.length-1;show(cur);};
  addEventListener('scroll',mark,{passive:true});addEventListener('hashchange',mark);mark();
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = resolve(process.argv[2] || defaultNotebook());
  if (!existsSync(join(dir, 'board.md'))) {
    console.error(`no board.md in ${dir}`);
    process.exit(2);
  }
  // self-hosted (SIL OFL, licences beside them) so the page renders the same offline; a fixed map, so no path reaches the disk
  const fonts = new Map(['public-sans', 'jetbrains-mono'].map((f) => [`/fonts/${f}.woff2`, readFileSync(join(import.meta.dirname, 'fonts', `${f}.woff2`))]));
  createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (fonts.has(path)) { res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'max-age=86400' }).end(fonts.get(path)); return; }
    if (path !== '/') { res.writeHead(404).end(); return; }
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

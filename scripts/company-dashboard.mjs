// The owner's briefing for the daybook-company AI company: what needs a decision, whether work is shipping, quality and spend.
// Read-only. Reads the CEO notebook (board.md, scorecard.md, decisions.md) and git merge history on every page load.
// One overview page plus one page per section, each showing everything the notebook records about it.
// Usage: node scripts/company-dashboard.mjs [notebook dir]   (default: <repo>/.worktrees/company-notebook/company)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PORT = 4400;

// Every page, in tab order. Any other path is a 404.
export const PAGES = {
  '/': 'Overview', '/agenda': 'Agenda', '/release': 'Release', '/spend': 'Spend', '/trust': 'Trust',
  '/departments': 'Departments', '/minutes': 'Minutes', '/follow-ups': 'Follow-ups', '/tasks': 'Tasks',
};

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
const STATUSES = ['in progress', 'waiting for owner', 'blocked', 'done'];

// One task per board row, classified for the owner: decide (blocked, waiting, or held for owner review), running,
// review (finished with an open review finding) or done.
export function readNotebook({ board, scorecard, decisions }) {
  const log = rowsWith(decisions, 'Why');
  const tables = parseTables(board);
  const main = tables.find((t) => t.head.includes('Status'));
  // a row written above the header parses as its own empty table; it is still a task, so read it under the real columns
  const strays = !main ? [] : tables
    .filter((t) => !t.rows.length && t.head.length === main.head.length && STATUSES.includes(t.head[main.head.indexOf('Status')]))
    .map((t) => ({ ...Object.fromEntries(main.head.map((h, i) => [h, t.head[i]])), stray: true }));
  const tasks = [...strays, ...(main?.rows ?? [])].map((r) => {
    const step = r['Step reached'] ?? '';
    const review = step.match(/open (\w+) review[^:]*:?\s*([^;]*)|(\d+) (\w+) review findings?/i);
    const hold = /do not merge|without owner review|redesign/i.test(step) || ['blocked', 'waiting for owner'].includes(r.Status);
    const kind = hold ? 'decide' : r.Status === 'in progress' ? 'running' : review ? 'review' : 'done';
    return {
      task: r.Task, dept: r.Department, branch: r.Branch, status: r.Status, updated: r.Updated, step, kind, stray: !!r.stray,
      severity: (review?.[1] ?? review?.[4])?.toLowerCase() ?? '', note: (review ? review[2] ?? review[0] : step).trim(),
      why: log.find((d) => d.Task === r.Task)?.Why ?? '',
      log: log.filter((d) => d.Task === r.Task || d.Task.startsWith(`${r.Task} (`)),
    };
  });
  const cycles = rowsWith(scorecard, 'First-pass green').map((r) => {
    const t = (r.Tokens ?? '').match(/([\d.]+)m weighted of ([\d.]+)m/) ?? [];
    const g = (r['First-pass green'] ?? '').match(/(\d+) of (\d+)/) ?? [];
    return {
      cycle: r.Cycle, tasks: parseInt(r.Tasks, 10) || 0, spent: +t[1] || 0, cap: +t[2] || 0, green: +g[1] || 0, of: +g[2] || 0,
      reverted: parseInt(r.Reverted, 10) || 0, overruled: parseInt(r.Overruled, 10) || 0,
      work: r.Tasks ?? '', firstPass: r['First-pass green'] ?? '', blocked: r.Blocked ?? '', capBy: (r.Tokens ?? '').match(/\(([^)]+)\)\s*$/)?.[1] ?? '',
    };
  });
  return { tasks, cycles, log, rates: rowsWith(scorecard, 'Workflow') };
}

// Branch -> {hash, date} of its newest merge commit, from `git log --format=%h%x09%ad%x09%s` (a bare subject also works).
// Fix branches are deleted after merging, so history is the record, not refs.
export function parseMergeSubjects(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split('\t');
    const branch = parts.at(-1).match(/(?:^Merge (?:branch ')?|from [\w.-]+\/)((?:fix|feature)\/[\w./-]+?)'?$/)?.[1];
    if (branch && !out.has(branch)) out.set(branch, parts.length === 3 ? { hash: parts[0], date: parts[1] } : {});
  }
  return out;
}

function mergedBranches(cwd, ref) {
  try { return parseMergeSubjects(execFileSync('git', ['log', ref, '--merges', '--date=short', '--format=%h%x09%ad%x09%s'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return new Map(); } // ref missing (no origin yet): nothing counts as merged there
}

const say = (n) => ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] ?? String(n);
const title = (s) => { const t = s.replace(/-/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
// The bug in plain words, from the CEO's decision log ("... (bug hunt wf_x, item 3/16): <bug>. maxAgents 25").
const problem = (t) => (t.why.match(/\):\s*(.+?)(?:\.?\s*maxAgents.*)?$/)?.[1] ?? t.note).replace(/\.$/, '');
const HOLD = /do not merge|without owner review/i;
// the merge record for a branch: {hash, date} (empty when only the subject is known), or null when not merged there
const at = (merges, branch) => (merges.has(branch) ? merges.get?.(branch) ?? {} : null);

// The latest cycle that ran fixes against the one before it: first-pass rate and tokens per task.
function trend(cycles) {
  const graded = cycles.filter((c) => c.of && c.tasks);
  if (graded.length < 2) return null;
  const pick = (c) => ({ name: c.cycle, quality: Math.round((100 * c.green) / c.of), perTask: c.spent / c.tasks });
  return { last: pick(graded.at(-1)), prev: pick(graded.at(-2)) };
}

// Everything the pages show, computed from the notebook and the branches merged into main and origin/main
// (Maps from parseMergeSubjects, or Sets when only membership is known).
export function briefing({ tasks, cycles, log = [], rates = [] }, { onMain, onGitHub }) {
  const where = (t) => (onGitHub.has(t.branch) ? 'On main and on GitHub' : onMain.has(t.branch) ? 'On main, not pushed' : 'Not merged');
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
      task: t.task, title: title(t.task), problem: problem(t), ask, urgent, status, where: where(t),
      evidence: t.step.replace(/;?\s*wf_[\w-]+/g, '').trim(),
      branch: t.branch, dept: t.dept, updated: t.updated, step: t.step, log: t.log,
      commands: verbs.map((verb) => ({ verb, command: `/daybook-company ${verb} ${t.task}` })),
    };
  }).sort((a, b) => b.urgent - a.urgent);
  const rank = { high: 0, medium: 1, low: 2 };
  const followUps = tasks.filter((t) => t.kind === 'review').sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3))
    .map((t) => ({ task: t.task, title: title(t.task), problem: problem(t), note: t.note, severity: t.severity, dept: t.dept, branch: t.branch, updated: t.updated, where: where(t) }));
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
    perFix: finished.length ? spent / finished.length : null,
    // closed without the owner: finished tasks over all settled ones (running work is not settled yet)
    autonomy: { closed: tasks.filter((t) => t.kind === 'done' || t.kind === 'review').length, of: tasks.filter((t) => t.kind !== 'running').length },
    trust,
    trend: trend(cycles),
    // every board action, newest first
    minutes: log.filter((d) => /^Board/.test(d.Department)).reverse().map((d) => ({
      date: d.Date, what: d.Task, dept: d.Department,
      said: d.Department.match(/owner instruction "([^"]+)"/)?.[1] ?? d.Why.match(/Owner: "([^"]+)"/)?.[1] ?? '',
      did: d.Why.replace(/^Owner: "[^"]*"\.?\s*/, ''),
    })),
    ledger: cycles.map((c) => ({ ...c, name: c.cycle.replace(/^\d{4}-\d{2}-\d{2}\s*/, '') || c.cycle.slice(5) })),
    rates,
    // a task waiting on the owner carries the agenda's label, so its mark and its word agree
    tasks: tasks.map((t) => ({
      ...t, urgent: HOLD.test(t.step) && onMain.has(t.branch), label: decisions.find((d) => d.task === t.task)?.status ?? cap(t.status || 'no status'),
      main: at(onMain, t.branch), github: at(onGitHub, t.branch),
    })),
    // decision-log rows that belong to no board task and are not board actions
    otherLog: log.filter((d) => !/^Board/.test(d.Department) && !tasks.some((t) => t.log.includes(d))),
  };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pct = (a, z) => (z ? Math.round((100 * a) / z) : 0);
const mt = (v) => `${v.toFixed(1)}m`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const day = (d) => { const x = new Date(`${d}T00:00:00`); return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
const num = (s) => (/^\d+$/.test(s) ? Number(s).toLocaleString('en-GB') : s);
const anchor = (task) => `task-${String(task).replace(/[^\w-]+/g, '-')}`;
const taskLink = (t) => `<a href="/tasks#${anchor(t.task)}">${esc(title(t.task))}</a>`;
const empty = (text) => `<p class="empty">${text}</p>`;
const page = (head, lede, ...parts) => `<h1 id="page-h">${esc(head)}</h1><p class="lede">${lede}</p>${parts.join('')}`;
const sheet = (h2, caption, inner) => `<section class="sheet" aria-label="${esc(h2)}"><div class="sec-h"><h2>${esc(h2)}</h2><span>${caption}</span></div>${inner}</section>`;
// a table that scrolls inside its own region on narrow screens, so the page never scrolls sideways
const table = (label, cols, rows, cls = '') => (rows.length ? `<div class="tbl" role="region" aria-label="${esc(label)}" tabindex="0"><table${cls ? ` class="${cls}"` : ''}>
  <thead><tr>${cols.map(([h, c]) => `<th scope="col"${c ? ` class="${c}"` : ''}>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((v, i) => `<td${cols[i][1] ? ` class="${cols[i][1]}"` : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '');
// a status as shape plus word: ringed red held, filled brass open, struck pine done, dashed ring running or not merged
const MARK = { decide: 'open', running: 'no', review: 'done', done: 'done' };
const mark = (cls, text) => `<span class="st"><i class="${cls}" aria-hidden="true"></i>${text}</span>`;
const taskMark = (t) => mark(t.urgent ? 'held' : MARK[t.kind], esc(t.label));
const mergeMark = (m, none) => (m ? mark('done', `${m.date ? esc(day(m.date)) : 'Yes'}${m.hash ? ` <small>${esc(m.hash)}</small>` : ''}`) : mark('no', none));
const station = (label, v, cls = '') => `<li class="stn ${cls}"><i aria-hidden="true"></i><b>${v}</b><span>${label}</span></li>`;
const releaseLine = (b) => `<ol class="line" aria-label="${b.finished} fixed, ${b.merged} merged into main, ${b.onGitHub} on GitHub, deploys not tracked">
  ${station('Fixed', b.finished)}${station('Merged', b.merged)}${station('GitHub', b.onGitHub)}${station('Deployed', '?', 'off')}</ol>`;
const KIND = { done: 'var(--pine)', review: 'var(--slate)', decide: 'var(--red)' };
const stack = (d) => `<div class="stack" aria-hidden="true">${[['done', d.clean], ['review', d.follow], ['decide', d.wait]].filter(([, v]) => v).map(([k, v]) => `<i style="width:${(100 * v) / d.total}%;background:${KIND[k]}"></i>`).join('')}</div>
  <small>${d.clean} closed clean${d.follow ? `, ${d.follow} with follow-ups` : ''}${d.wait ? `, ${d.wait} waiting on you` : ''}</small>`;
const agendaHead = (n) => (n ? `${say(n)} ${n === 1 ? 'motion' : 'motions'} for the board.` : 'No motions for the board.');

const motion = (d, i, full) => `<li class="motion" id="motion-${i + 1}">
  <span class="no"><i class="mk ${d.urgent ? 'held' : 'open'}" aria-hidden="true"></i>${i + 1}</span>
  <div><div class="mt"><h2>${esc(d.title)}</h2><span class="chip ${d.urgent ? 'held' : 'open'}">${esc(d.status)}</span></div>
  <p>${esc(d.problem)}.</p>
  ${full ? `<dl class="facts"><dt>Where</dt><dd>${esc(d.where)}</dd><dt>Branch</dt><dd>${esc(d.branch)}</dd><dt>Department</dt><dd>${esc(d.dept)}</dd>
    <dt>Updated</dt><dd>${esc(day(d.updated))}</dd><dt>Step reached</dt><dd>${esc(d.step)}</dd>
    ${d.log.map((l) => `<dt>CEO, ${esc(day(l.Date))}</dt><dd>${esc(l.Why)}</dd>`).join('')}</dl>`
    : `<details><summary>Evidence</summary><p>${esc(d.where)}. ${esc(d.evidence)}</p></details>`}
  <p class="ask${d.urgent ? ' urgent' : ''}">${esc(d.ask)}</p>
  <div class="cmds">${d.commands.map((c, j) => `<div class="cmd${j ? '' : ' pri'}"><code>${esc(c.command)}</code><button type="button" data-c="${esc(c.command)}" aria-label="Copy the ${esc(c.verb)} command for ${esc(d.task)}">Copy</button></div>`).join('')}</div>
  </div></li>`;
const agenda = (b, full) => (b.decisions.length ? `<ol class="agenda sheet">${b.decisions.map((d, i) => motion(d, i, full)).join('')}</ol>`
  : '<p class="empty sheet">Nothing is waiting for the board. The company is working on its own.</p>');
const minute = (a, full) => `<li class="min"><time datetime="${esc(a.date)}">${esc(day(a.date))}</time><s aria-hidden="true"></s><span><b>${esc(title(a.what))}.</b>${a.said ? ` You said “${esc(a.said)}”.` : ''}${full ? `<small>${esc(a.did)}</small><small>${esc(a.dept)}</small>` : ''}</span></li>`;
const followUp = (f, full) => `<li><b>${full ? `<a href="/tasks#${anchor(f.task)}">${esc(f.title)}</a>` : esc(f.title)}</b><p>${esc(cap(f.note))}<small>Original fix: ${esc(f.problem)}</small>${full ? `<small>${esc(f.dept)} · ${esc(f.branch)} · ${esc(f.where)} · updated ${esc(day(f.updated))}</small>` : ''}</p><span class="sev ${esc(f.severity)}">${esc(f.severity ? cap(f.severity) : 'Open')}</span></li>`;
const followCount = (b) => `${b.followUps.length} open${b.followUps.length ? (b.high ? `, ${b.high} high severity` : ', none high severity') : ''}`;

const VIEWS = {
  '/': (b) => {
    const n = b.decisions.length;
    // a scoped claim, not "healthy": health issues are named when the data shows any
    const lead = (b.health.length ? `Worth a look: ${b.health.join('; ')}. ` : 'Everything else ran without you: ')
      + `${b.autonomy.closed} of ${plural(b.autonomy.of, 'task', 'tasks')} closed on their own, and ${b.onGitHub} of ${plural(b.finished, 'finished fix is', 'finished fixes are')} on GitHub.`
      + (b.running ? ` ${plural(b.running, 'task is', 'tasks are')} in progress right now.` : '');
    const t = b.trend, pc = (v) => `${v}%`;
    const delta = (now2, before, fmt, higherIsBetter) => {
      if (fmt(now2) === fmt(before)) return '<small>Same as the cycle before</small>';
      const good = higherIsBetter ? now2 > before : now2 < before;
      return `<small class="${good ? 'good' : 'worse'}">${now2 > before ? 'Up' : 'Down'} from ${fmt(before)} the cycle before</small>`;
    };
    const shown = b.ledger.slice(-4), mins = b.minutes.slice(0, 5);
    return `<section id="agenda" aria-labelledby="page-h">
    <h1 id="page-h">${esc(agendaHead(n))}</h1>
    <p class="lede">${esc(lead)}</p>
    ${agenda(b, false)}
    ${n ? '<p class="more"><a href="/agenda">Open the full agenda with every detail</a></p>' : ''}
  </section>
  <aside id="reports" class="reports" aria-label="Standing reports">
    <section class="rep sheet"><h2><a href="/release">Release line</a><span>checked against git</span></h2>
      ${releaseLine(b)}
      <p class="note">${plural(b.fixes - b.finished, 'fix is', 'fixes are')} parked or blocked. Deploys are not tracked yet.</p>
    </section>
    <section class="rep sheet"><h2><a href="/spend">Spend</a><span>weighted tokens</span></h2>
      <div class="row"><span>Used of budget</span><b>${mt(b.spent)} of ${b.budget}m</b></div>
      <div class="meter"><i style="width:${Math.min(100, pct(b.spent, b.budget))}%"></i></div>
      ${shown.length ? `<ol class="ledger">${shown.map((c) => `<li><span>${esc(c.name)}${c.cap && c.spent / c.cap > 0.9 ? `<small>Used ${pct(c.spent, c.cap)}% of its cap</small>` : ''}</span>
        <i class="use" aria-hidden="true"><i style="width:${Math.min(100, pct(c.spent, c.cap))}%"></i></i><b>${mt(c.spent)} of ${c.cap}m</b></li>`).join('')}</ol>
      ${b.ledger.length > 4 ? `<p class="note">Latest four cycles. <a href="/spend">See all ${b.ledger.length}</a>.</p>` : ''}` : '<p class="note">No cycles recorded yet.</p>'}
      ${b.perFix == null ? '' : `<p class="note">About ${mt(b.perFix)} tokens per finished fix.</p>`}
    </section>
    <section class="rep sheet"><h2><a href="/trust">Trust</a><span>earned autonomy</span></h2>
      <div class="row"><span>Closed without you</span><b>${pct(b.autonomy.closed, b.autonomy.of)}%</b></div>
      <div class="row"><span>Passed every check first time</span><b>${b.quality == null ? 'None yet' : `${b.quality}%`}</b></div>
      ${t ? `<div class="row"><span>First pass, latest cycle</span><b>${pc(t.last.quality)}</b>${delta(t.last.quality, t.prev.quality, pc, true)}</div>
      <div class="row"><span>Tokens per task, latest cycle</span><b>${mt(t.last.perTask)}</b>${delta(t.last.perTask, t.prev.perTask, mt, false)}</div>` : ''}
      <div class="row"><span>Changes you reverted</span><b>${b.trust.reverted}</b></div>
      <div class="row"><span>CEO decisions you overruled</span><b>${b.trust.overruled}</b></div>
    </section>
    <section class="rep sheet"><h2><a href="/departments">Departments</a></h2>
      ${b.depts.map((d) => `<div class="dept"><div>${esc(d.name)}<span>${plural(d.total, 'assignment', 'assignments')}</span></div>${stack(d)}</div>`).join('') || '<p class="note">No assignments yet.</p>'}
    </section>
  </aside>
  <section id="minutes" class="sheet" aria-labelledby="minutes-h">
    <div class="sec-h"><h2 id="minutes-h"><a href="/minutes">Minutes</a></h2><span>${b.minutes.length > mins.length ? `Latest ${mins.length} of ${b.minutes.length}` : 'Your board actions'}</span></div>
    ${mins.length ? `<ol class="minutes">${mins.map((a) => minute(a, false)).join('')}</ol>` : empty('No board actions recorded yet.')}
  </section>
  <section id="follow-ups" class="sheet" aria-labelledby="fu-h">
    <div class="sec-h"><h2 id="fu-h"><a href="/follow-ups">Follow-ups</a></h2><span>${followCount(b)}</span></div>
    ${b.followUps.length ? `<ul class="fu">${b.followUps.map((f) => followUp(f, false)).join('')}</ul>` : empty('No open follow-ups.')}
  </section>`;
  },

  '/agenda': (b) => page(agendaHead(b.decisions.length),
    'Every decision waiting for you, with all the evidence the notebook and git hold: where the branch is, the step it reached and the CEO’s reasoning.',
    agenda(b, true)),

  '/release': (b) => {
    const rows = b.tasks.filter((t) => /^(fix|feature)\//.test(t.branch));
    return page(`${b.merged} of ${plural(b.fixes, 'fix', 'fixes')} merged into main, ${b.onGitHub} on GitHub.`,
      `${plural(b.finished, 'fix is', 'fixes are')} finished and ${b.fixes - b.finished} parked or blocked. Merges are read from git history, not from the board. Deploys are not tracked yet.`,
      `<section class="sheet rep" aria-label="Release line">${releaseLine(b)}</section>`,
      sheet('Every branch', `${rows.length} on the board`, table('Every branch', [['Task'], ['Branch'], ['Status'], ['Merged into main'], ['On GitHub']],
        rows.map((t) => [taskLink(t), esc(t.branch), taskMark(t), mergeMark(t.main, 'Not merged'), mergeMark(t.github, t.main ? 'Not pushed' : 'Not merged')]), 'wide') || empty('No fix or feature branches on the board yet.')));
  },

  '/spend': (b) => page(`${mt(b.spent)} of ${b.budget}m used across ${plural(b.ledger.length, 'cycle', 'cycles')}.`,
    `Weighted tokens (input 1, cache write 1.25, cache read 0.1, output 5), not money.${b.perFix == null ? '' : ` About ${mt(b.perFix)} per finished fix.`}`,
    `<section class="sheet rep" aria-label="Budget"><div class="row"><span>Used of budget</span><b>${mt(b.spent)} of ${b.budget}m</b></div><div class="meter"><i style="width:${Math.min(100, pct(b.spent, b.budget))}%"></i></div></section>`,
    sheet('Every cycle', 'oldest first', table('Every cycle', [['Cycle', 'nw'], ['Work'], ['Spent', 'n'], ['Cap', 'n'], ['Cap set by'], ['Used', 'n']],
      b.ledger.map((c) => [esc(c.cycle), esc(c.work), mt(c.spent), `${c.cap}m`, esc(c.capBy ? cap(c.capBy) : 'Not recorded'),
        `<span class="uc"><i class="use" aria-hidden="true"><i style="width:${Math.min(100, pct(c.spent, c.cap))}%"></i></i>${pct(c.spent, c.cap)}%</span>`]), 'wide') || empty('No cycles recorded yet.')),
    sheet('Rates by workflow', 'from run-tokens after each run', table('Rates by workflow', [['Workflow'], ['Runs', 'n'], ['Agents (median)', 'n'], ['Weighted tokens per agent', 'n']],
      b.rates.map((r) => [esc(r.Workflow), esc(r.Runs), esc(r['Agents (median)']), esc(num(r['Weighted per agent'] ?? ''))])) || empty('No workflow rates recorded yet.'))),

  '/trust': (b) => {
    let prev = null;
    const rows = b.ledger.map((c) => {
      const q = c.of && c.tasks ? Math.round((100 * c.green) / c.of) : null;
      const vs = q == null || prev == null ? '' : q === prev ? 'Same' : `<span class="${q > prev ? 'good' : ''}">${q > prev ? 'Up' : 'Down'} from ${prev}%</span>`;
      if (q != null) prev = q;
      return [esc(c.cycle), esc(c.firstPass || 'Not recorded'), q == null ? 'Not graded' : `${q}%`, vs, c.tasks ? mt(c.spent / c.tasks) : '', esc(c.blocked || '0'), String(c.reverted), String(c.overruled)];
    });
    return page(`${pct(b.autonomy.closed, b.autonomy.of)}% of settled tasks closed without you.`,
      'Reverts, overrules, the first-pass rate and cost per task are how the company earns more autonomy. Every cycle is listed, each compared with the graded cycle before it.',
      `<section class="sheet rep" aria-label="Totals">
        <div class="row"><span>Closed without you</span><b>${b.autonomy.closed} of ${b.autonomy.of}</b></div>
        <div class="row"><span>Passed every check first time</span><b>${b.quality == null ? 'None yet' : `${b.quality}%`}</b></div>
        <div class="row"><span>Changes you reverted</span><b>${b.trust.reverted}</b></div>
        <div class="row"><span>CEO decisions you overruled</span><b>${b.trust.overruled}</b></div></section>`,
      sheet('Every cycle', 'oldest first', table('Trust by cycle', [['Cycle', 'nw'], ['First-pass green', 'w'], ['Rate', 'n'], ['Change', 'nw'], ['Tokens per task', 'n'], ['Blocked', 'w'], ['Reverted', 'n'], ['Overruled', 'n']], rows, 'wide') || empty('No cycles recorded yet.')));
  },

  '/departments': (b) => page(`${plural(b.depts.length, 'department', 'departments')}, ${plural(b.tasks.length, 'assignment', 'assignments')}.`,
    'Each department with every task it was given, and where each one stands.',
    b.depts.map((d) => sheet(d.name, plural(d.total, 'assignment', 'assignments'), `<div class="dept-sum">${stack(d)}</div>${table(`${d.name} tasks`, [['Task'], ['Status'], ['Branch'], ['Updated']],
      b.tasks.filter((t) => t.dept === d.name).map((t) => [taskLink(t), taskMark(t), esc(t.branch), esc(day(t.updated))]), 'mid')}`)).join('') || `<div class="sheet">${empty('No assignments yet.')}</div>`),

  '/minutes': (b) => page(`${cap(plural(b.minutes.length, 'board action', 'board actions'))} recorded.`,
    'Everything you asked the CEO to do as the board, newest first: your words and what was done.',
    `<section class="sheet" aria-label="Minutes">${b.minutes.length ? `<ol class="minutes">${b.minutes.map((a) => minute(a, true)).join('')}</ol>` : empty('No board actions recorded yet.')}</section>`),

  '/follow-ups': (b) => page(`${cap(followCount(b))}.`,
    'Review findings on finished work, highest severity first, with the fix each one came from.',
    `<section class="sheet" aria-label="Follow-ups">${b.followUps.length ? `<ul class="fu">${b.followUps.map((f) => followUp(f, true)).join('')}</ul>` : empty('No open follow-ups.')}</section>`),

  '/tasks': (b) => page(`${plural(b.tasks.length, 'task', 'tasks')} on the board.`,
    'Every row of the CEO’s board in the order it was written, with the decision-log entries for each task.',
    `<section class="sheet" aria-label="Tasks">${b.tasks.length ? `<ol class="recs">${b.tasks.map((t) => `<li class="rec" id="${anchor(t.task)}">
      <div class="rh"><h2>${esc(title(t.task))}</h2>${taskMark(t)}</div>
      <p class="sub">${esc(t.dept)} · ${esc(t.branch)} · updated ${esc(day(t.updated))}${t.stray ? ' · written above the board’s header row' : ''}</p>
      <p>${esc(t.step)}</p>
      ${t.log.length ? `<ol class="log">${t.log.map((l) => `<li><b>${esc(day(l.Date))}, ${esc(l.Task)}</b> · ${esc(l.Department)} · ${esc(l['Serial/parallel'])}<br>${esc(l.Why)}</li>`).join('')}</ol>` : ''}
    </li>`).join('')}</ol>` : empty('No tasks on the board yet.')}</section>`,
    b.otherLog.length ? sheet('Other decision-log entries', 'not tied to a board row', `<ol class="recs">${b.otherLog.map((l) => `<li class="rec"><p class="sub">${esc(day(l.Date))} · ${esc(l.Department)} · ${esc(l['Serial/parallel'])}</p><p><b>${esc(l.Task)}.</b> ${esc(l.Why)}</p></li>`).join('')}</ol>`) : ''),
};

const CSS = `
  @font-face{font-family:"Public Sans";src:url(/fonts/public-sans.woff2) format("woff2");font-weight:100 900;font-display:swap}
  @font-face{font-family:"JetBrains Mono";src:url(/fonts/jetbrains-mono.woff2) format("woff2");font-weight:100 800;font-display:swap}
  :root{--book:#1E3A34;--book-tx:#C9D9D1;--ground:#F1F4F2;--sheet:#FFFFFF;--ink:#17201D;--gr:#44504B;--mu:#58635E;--line:#DAE2DE;--rule:#7C8983;
    --red:#B4372A;--redbg:#FBECE9;--brass:#7F5910;--brass-mark:#B7841F;--brassbg:#F7EFDC;--pine:#2B6E48;--slate:#2F6F9F}
  *{box-sizing:border-box} html{scroll-padding-top:76px}
  body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.55 "Public Sans",system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
  ::selection{background:#CFE3D8;color:var(--ink)}
  a{color:inherit;text-decoration-color:var(--rule);text-underline-offset:3px} a:hover{text-decoration-color:currentColor}
  :focus-visible{outline:2px solid var(--slate);outline-offset:2px;border-radius:4px}
  .bar{position:sticky;top:0;z-index:5;background:var(--book);color:var(--book-tx);display:flex;align-items:center;gap:32px;padding:0 32px;height:60px;overflow-x:auto;scrollbar-width:none}
  .bar::-webkit-scrollbar{display:none}
  .bar>a{color:#fff;font-weight:700;white-space:nowrap;text-decoration:none}
  .bar :focus-visible{outline-color:#E0B54A;outline-offset:-3px}
  .tabs{display:flex;height:60px;gap:2px;margin:0;padding:0;list-style:none}
  .tabs a{display:flex;align-items:center;height:100%;padding:0 12px;text-decoration:none;font-weight:500;color:var(--book-tx);border-bottom:3px solid transparent;white-space:nowrap}
  .tabs a:hover{color:#fff} .tabs a[aria-current]{color:#fff;border-bottom-color:#E0B54A}
  .tabs em{font-style:normal;background:var(--red);color:#fff;font-size:12.5px;font-weight:700;border-radius:9px;padding:0 7px;margin-left:8px;line-height:18px}
  .meta{margin-left:auto;font-size:12.5px;text-align:right;white-space:nowrap}
  main{max-width:1320px;margin:0 auto;padding:28px 32px 64px}
  .ov{display:grid;grid-template-columns:minmax(0,1fr) 400px;gap:24px 28px;grid-template-areas:"agenda reports" "minutes reports" "follow follow";grid-template-rows:auto 1fr auto}
  #agenda{grid-area:agenda} #reports{grid-area:reports} #minutes{grid-area:minutes;align-self:start} #follow-ups{grid-area:follow}
  .pg{max-width:1120px;display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-content:start}
  h1{font-size:28px;line-height:1.15;font-weight:700;letter-spacing:-.02em;margin:0 0 6px;text-wrap:balance}
  .pg h1{margin:0} .pg .lede{margin:-12px 0 4px}
  h2{font-size:15px;font-weight:700;margin:0 0 10px}
  .lede{color:var(--gr);margin:0 0 20px;max-width:72ch}
  .more{margin:12px 0 0;font-size:12.5px;font-weight:600}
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
  .facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 16px;margin:10px 0 0;padding:10px 12px;border-radius:8px;background:var(--ground);font-size:12.5px}
  .facts dt{font-weight:600;color:var(--mu)} .facts dd{margin:0;color:var(--gr);overflow-wrap:anywhere}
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
  .pg .line{max-width:560px}
  @keyframes draw{from{transform:scaleX(0)}}
  .stn{text-align:center;position:relative;z-index:1;font-size:12.5px;color:var(--gr)} .stn i{display:block;width:20px;height:20px;border-radius:50%;background:#fff;border:3px solid var(--pine);margin:0 auto 6px}
  .stn b{display:block;font-size:15px;color:var(--ink)} .stn.off i{border-style:dashed;border-color:var(--rule)} .stn.off b{color:var(--mu)}
  .note{font-size:12.5px;color:var(--mu);margin:8px 0 0}
  .row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:2px 12px;padding:8px 0;border-top:1px solid var(--line)} .row:first-of-type{border-top:0}
  .row>span{color:var(--gr)} .row b{font-weight:700;text-align:right} .row small{grid-column:1/-1;font-size:12.5px;color:var(--mu)} .row small.good{color:var(--pine)} .row small.worse{color:var(--gr)}
  .meter{height:6px;border-radius:3px;background:#E3E9E6;margin:2px 0 12px;overflow:hidden} .meter i{display:block;height:100%;background:var(--slate)}
  .pg .meter{margin-bottom:4px}
  .ledger{list-style:none;margin:0;padding:0} .ledger li{display:grid;grid-template-columns:minmax(0,1fr) 72px auto;gap:12px;align-items:center;padding:6px 0;border-top:1px solid var(--line);font-size:12.5px}
  .ledger span{color:var(--gr);overflow-wrap:anywhere} .ledger b{font-weight:600;text-align:right;white-space:nowrap}
  .use{display:block;height:4px;border-radius:2px;background:#E3E9E6;overflow:hidden} .use i{display:block;height:100%;background:var(--slate)}
  .ledger small{display:block;font-size:12.5px;color:var(--ink);font-weight:600}
  .dept{padding:10px 0;border-top:1px solid var(--line)} .dept:first-of-type{border-top:0}
  .dept div{display:flex;justify-content:space-between;font-weight:600} .dept div span{font-weight:400;color:var(--mu);font-size:12.5px}
  .stack{display:flex;gap:2px;height:6px;border-radius:3px;overflow:hidden;background:#E3E9E6;margin:8px 0 6px} .dept small,.dept-sum small{font-size:12.5px;color:var(--gr)}
  .dept-sum{padding:0 24px;max-width:560px}
  .minutes{list-style:none;margin:0;padding:4px 24px 8px}
  .min{display:grid;grid-template-columns:64px 16px minmax(0,1fr);gap:10px;align-items:baseline;padding:10px 0;border-top:1px solid var(--line)} .min:first-child{border-top:0}
  .min time{color:var(--mu);font-size:12.5px} .min s{display:block;width:14px;height:2px;background:var(--pine);margin-top:10px} .min span{color:var(--gr)} .min b{font-weight:600;color:var(--ink)}
  .min small{display:block;font-size:12.5px;margin-top:2px;overflow-wrap:anywhere} .min small+small{color:var(--mu)}
  .sec-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:16px 24px 0} .sec-h span{color:var(--mu);font-size:12.5px}
  .fu{list-style:none;margin:0;padding:6px 24px 10px}
  .fu li{display:grid;grid-template-columns:minmax(180px,260px) minmax(0,1fr) auto;gap:4px 20px;padding:12px 0;border-top:1px solid var(--line)} .fu li:first-child{border-top:0}
  .fu b{font-weight:600} .fu p{margin:0;color:var(--ink)} .fu p small{display:block;color:var(--mu);font-size:12.5px;margin-top:2px;overflow-wrap:anywhere}
  .sev{font-size:12.5px;font-weight:600;border-radius:5px;padding:2px 8px;height:fit-content;color:var(--gr);background:var(--ground)} .sev.high{color:var(--red);background:var(--redbg)}
  .tbl{overflow-x:auto;margin-top:8px;overscroll-behavior-x:contain;border-radius:0 0 10px 10px}
  table{width:100%;border-collapse:collapse} table.wide{min-width:760px} table.mid{min-width:520px}
  th{font-size:12.5px;font-weight:600;color:var(--mu);text-align:left;padding:8px 12px;white-space:nowrap;border-bottom:1px solid var(--line)}
  td{padding:10px 12px;border-top:1px solid var(--line);color:var(--gr);vertical-align:baseline}
  tbody tr:first-child td{border-top:0} td:first-child{color:var(--ink);font-weight:600}
  th:first-child,td:first-child{padding-left:24px} th:last-child,td:last-child{padding-right:24px}
  .n{text-align:right;white-space:nowrap} .nw{white-space:nowrap} td.w{min-width:200px} td small{color:var(--mu);font-size:12.5px}
  .good{color:var(--pine)}
  .uc{display:inline-flex;align-items:center;gap:8px} .uc .use{width:56px}
  .st{display:inline-flex;align-items:center;gap:8px;white-space:nowrap;color:var(--gr)}
  .st i{flex:none;width:12px;height:12px;border-radius:50%}
  .st .held{border:3px solid var(--red);background:#fff} .st .open{background:var(--brass-mark)}
  .st .done{width:14px;height:2px;border-radius:0;background:var(--pine)} .st .no{border:2px dashed var(--rule)}
  .recs{list-style:none;margin:0;padding:0}
  .rec{padding:16px 24px;border-top:1px solid var(--line)} .rec:first-child{border-top:0}
  .rh{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap} .rh h2{margin:0}
  .rec p{margin:6px 0 0;color:var(--gr);overflow-wrap:anywhere;max-width:80ch} .rec p.sub{margin-top:2px;font-size:12.5px;color:var(--mu)} .rec p b{color:var(--ink);font-weight:600}
  .log{list-style:none;margin:10px 0 0;padding:10px 12px;border-radius:8px;background:var(--ground);display:grid;gap:10px;font-size:12.5px;color:var(--gr);overflow-wrap:anywhere}
  .log b{color:var(--ink);font-weight:600}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  @media (max-width:1360px){.meta{display:none}}
  @media (max-width:1060px){.ov{grid-template-columns:minmax(0,1fr);grid-template-areas:"agenda" "reports" "minutes" "follow"}.bar{gap:16px;padding:0 16px}}
  @media (max-width:720px){main{padding:20px 16px 48px}
    .motion{padding:16px;grid-template-columns:32px minmax(0,1fr)}.cmd{flex-wrap:wrap}.fu li{grid-template-columns:minmax(0,1fr) auto}.fu li p{grid-column:1/-1}.fu .sev{grid-area:1/2}
    .minutes,.fu{padding-left:16px;padding-right:16px}.sec-h{padding:16px 16px 0}.rec{padding:14px 16px}.dept-sum{padding:0 16px}
    th:first-child,td:first-child{padding-left:16px} th:last-child,td:last-child{padding-right:16px}
    .facts{grid-template-columns:minmax(0,1fr);gap:0}.facts dd{margin-bottom:6px}}
  @media (max-width:520px){.bar>a{display:none}.bar{padding:0 8px}.tabs{gap:0}.tabs a{padding:0 8px;font-size:14px}.tabs em{margin-left:5px}}
  @media (max-width:360px){.tabs a{padding:0 6px;font-size:13px}}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

// One page: the shared meeting bar, then that page's view. Returns null for a path that is not a page.
export function renderPage(path, b, now = new Date()) {
  if (!Object.hasOwn(PAGES, path)) return null;
  const n = b.decisions.length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${path === '/' ? 'Daybook company' : `${PAGES[path]} · Daybook company`}</title>
  <link rel="preload" href="/fonts/public-sans.woff2" as="font" type="font/woff2" crossorigin>
  <style>${CSS}</style></head><body>
  <header class="bar"><a href="/">Daybook company</a>
    <nav aria-label="Pages"><ul class="tabs">${Object.entries(PAGES).map(([href, name]) => `<li><a href="${href}"${href === path ? ' aria-current="page"' : ''}>${name}${href === '/agenda' && n ? `<em aria-label="${n} waiting">${n}</em>` : ''}</a></li>`).join('')}</ul></nav>
    <span class="meta">${esc(now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))}, read from the notebook and git at ${esc(now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}</span>
  </header>
  <main class="${path === '/' ? 'ov' : 'pg'}">${VIEWS[path](b)}</main>
  <p id="say" class="sr" aria-live="polite"></p>
  <script>
  const say=document.getElementById('say');
  document.addEventListener('click',e=>{const b=e.target.closest('button[data-c]');if(!b)return;
    navigator.clipboard.writeText(b.dataset.c).then(()=>{b.textContent='Copied';say.textContent='Copied: '+b.dataset.c;},
      ()=>{b.textContent='Copy failed';say.textContent='Copy failed. Select the command text and copy it yourself.';})
    .finally(()=>setTimeout(()=>{b.textContent='Copy';},2000));});
  // on a narrow bar, bring the current tab into view; scrollIntoView would scroll the page too, so move only the bar
  const bar=document.querySelector('.bar'),cur=bar.querySelector('[aria-current]');
  if(cur&&bar.scrollWidth>bar.clientWidth)bar.scrollLeft=Math.max(0,cur.offsetLeft-16);
  </script></body></html>`;
}

export const render = (b, now) => renderPage('/', b, now);

// The notebook lives on the company/notebook branch, checked out beside the main repository; fall back to this checkout's copy.
function defaultNotebook() {
  const here = resolve(import.meta.dirname, '..');
  let repo = here;
  try { repo = dirname(resolve(here, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: here, encoding: 'utf8' }).trim())); } catch { /* not a git checkout */ }
  const live = join(repo, '.worktrees', 'company-notebook', 'company');
  return existsSync(live) ? live : join(here, 'company');
}

// The read-only server for a notebook directory: fonts from a fixed map, the pages in PAGES, 404 for anything else.
export function createDashboard(dir) {
  // self-hosted (SIL OFL, licences beside them) so the page renders the same offline; a fixed map, so no path reaches the disk
  const fonts = new Map(['public-sans', 'jetbrains-mono'].map((f) => [`/fonts/${f}.woff2`, readFileSync(join(import.meta.dirname, 'fonts', `${f}.woff2`))]));
  return createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (fonts.has(path)) { res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'max-age=86400' }).end(fonts.get(path)); return; }
    if (!Object.hasOwn(PAGES, path)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found'); return; }
    try {
      const read = (f) => readFileSync(join(dir, f), 'utf8');
      const nb = readNotebook({ board: read('board.md'), scorecard: read('scorecard.md'), decisions: read('decisions.md') });
      const html = renderPage(path, briefing(nb, { onMain: mergedBranches(dir, 'main'), onGitHub: mergedBranches(dir, 'origin/main') }));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(`Could not build the briefing: ${err.message}`);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = resolve(process.argv[2] || defaultNotebook());
  if (!existsSync(join(dir, 'board.md'))) {
    console.error(`no board.md in ${dir}`);
    process.exit(2);
  }
  createDashboard(dir).listen(PORT, '127.0.0.1', () => console.log(`Daybook briefing: http://localhost:${PORT}  (notebook: ${dir})`));
}

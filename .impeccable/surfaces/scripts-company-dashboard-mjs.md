---
version: 1
slug: "scripts-company-dashboard-mjs"
primary_target: "scripts/company-dashboard.mjs"
related_targets: []
---

# Company dashboard

Scope: the owner briefing served by `npm run dashboard` (`scripts/company-dashboard.mjs`). Mode: Operate. Audience: the owner alone, mostly desktop, once or twice a day. Task: see what needs a decision, act by copying the right `/daybook-company` command, then confirm the company is healthy. Every section survives (decisions, release line, spend, trust and trend, approvals, departments, follow-ups); the owner rejected a generic admin template and a bare report.

## Direction contract

THESIS: The owner is the board; each visit is a short board meeting with numbered motions to resolve. Refuses the SaaS sidebar plus identical KPI cards and the editorial report.

OWN-WORLD: Minute-book green meeting bar (#1E3A34) with standard tabs, green-tinted neutral ground, white sheets on 1px rules. Brick red for a held or urgent motion, brass for an open motion, pine for resolved, slate for spend. Public Sans in three sizes; rank by weight. Status marks carry shape: filled brass circle open, ringed red circle held, struck pine bar resolved.

STORY: The owner sees how many motions wait, reads each in plain words, opens the evidence when needed, copies one of two visible commands, then scans standing reports and the minutes to confirm the rest ran without them.

PAGES: The overview (`/`) is the short meeting; each section also has its own page with every row the notebook and git hold, never a latest-N slice: `/agenda`, `/release`, `/spend`, `/trust`, `/departments`, `/minutes`, `/follow-ups`, `/tasks`. The bar has one tab per page.

FIRST VIEWPORT (overview): Green bar with Overview, Agenda (count), Release, Spend, Trust, Departments, Minutes, Follow-ups, Tasks. Left column: computed headline and health line, then the agenda of numbered motions, each with problem, status chip, evidence disclosure and two command rows with Copy. Right column 400px: release line Fixed to Merged to GitHub to Deployed (not tracked), spend, trust and trend. Primary action is the first motion's first Copy.

FORM: The board pack, position 3 of 7 on the grounded list, seed: 54b4b958116d9abb. Raises kept: agenda owns the viewport; fixed status marks; evidence only when opened; three type sizes; shape plus colour for every state. Signature move: motions resolved by copying a command, recorded later as struck minutes; the release line draws once on load.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

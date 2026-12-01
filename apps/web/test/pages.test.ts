import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const count = (source: string, needle: RegExp) => (source.match(needle) ?? []).length;
const primary = /className="(?:button-link )?primary"/g;

test("wishlist cards use goalStatus pills", () => {
  const src = read("features/wishlist/wishlist-page.tsx");
  assert.match(src, /import \{[^}]*\bgoalStatus\b[^}]*\} from "..\/..\/lib\/wishlist"/);
  assert.match(src, /import \{ StatusPill \}/);
  assert.match(src, /<StatusPill status=\{goalStatus\(item, today\)\} \/>/);
  assert.match(src, /<article [^>]*className=\{`card wishlist-card /);
  assert.match(src, /<section className="wishlist-list"/);
  assert.ok(!src.includes("item.state[0].toUpperCase()"));
  assert.ok(src.includes('className="wishlist-state"'));
});

test("journal prompt matches the dashboard prompt card", () => {
  const src = read("features/journal/day-editor.tsx");
  assert.match(src, /<section className="prompt-card" aria-label="Today’s prompt">/);
  assert.match(src, /<p className="prompt-text" aria-live="polite">/);
  // Home and the journal share one offset through usePromptOffset, which reads and writes it per user and day.
  assert.match(src, /usePromptOffset\(userId, today\)/);
  assert.match(read("features/dashboard/dashboard-page.tsx"), /<DayEditor date=\{today\} variant="home" \/>/);
  const hook = read("components/use-prompt-offset.ts");
  assert.match(hook, /readPromptOffset\(localStorage, userId, today\)/);
  assert.match(hook, /writePromptOffset\(localStorage, userId, today, offset \+ 1\)/);
  assert.ok(!src.includes('className="prompt"'));
});

test("one primary per page outside dialogs", () => {
  // Home has no primary of its own: its one action is writing, in the day editor.
  assert.equal(count(read("features/dashboard/home-view.tsx"), primary), 0);
  assert.equal(count(read("features/wishlist/wishlist-page.tsx"), primary), 1);
  assert.equal(count(read("features/thoughts/thought-list-page.tsx"), primary), 1);
  const journal = read("features/journal/day-editor.tsx");
  assert.equal(count(journal, primary), 2);
  // Start writing hides whenever the restore button (otherDevice.text !== false) is showing.
  assert.match(journal, /isToday && showOnboarding && !restorePending &&/);
  assert.match(journal, /const restorePending = otherDevice\?\.date === date && otherDevice\.text !== false;/);
  assert.match(journal, /\{otherDevice\.text !== false && <button type="button" className="primary"/);
});

test("destructive confirm uses --bad", () => {
  assert.match(read("app/globals.css"), /^\.danger \{[^}]*var\(--bad\)/m);
  assert.ok(read("components/confirm-dialog.tsx").includes('className="danger"'));
});

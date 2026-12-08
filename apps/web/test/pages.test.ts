import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const count = (source: string, needle: RegExp) => (source.match(needle) ?? []).length;
const primary = /className="(?:button-link )?primary"/g;

test("wishlist rows are ruled articles with the end column and no status pill", () => {
  const src = read("features/wishlist/wishlist-page.tsx");
  const row = read("features/wishlist/wishlist-row.tsx");
  assert.match(src, /<WishlistRow item=\{item\}/);
  assert.match(src, /<section className=\{`leaf \$\{styles\.list\}`\} id="wishlist-panel" role="tabpanel"/);
  assert.match(row, /<article id=\{`wishlist-item-\$\{item\.id\}`\} tabIndex=\{-1\} aria-labelledby=\{titleId\}/);
  assert.match(row, /<p className=\{styles\.when\}>\{wishlistWhen\(item, today\)\}<\/p>/);
  assert.ok(!src.includes("StatusPill") && !row.includes("StatusPill"));
  assert.ok(!src.includes("item.state[0].toUpperCase()"));
});

test("the day leaf labels its question and shuffles it only on today", () => {
  const src = read("features/journal/day-editor.tsx");
  assert.match(src, /\{isToday \? "Today’s question" : "This day’s question"\}/);
  assert.match(src, /<p className=\{styles\.questionText\} aria-live="polite">\{dailyPrompt\(date, isToday \? offset : 0\)\}<\/p>/);
  assert.match(src, /\{isToday && <button type="button" className=\{`plain \$\{styles\.another\}`\} onClick=\{nextPrompt\}>/);
  assert.match(src, /usePromptOffset\(userId, today\)/);
  assert.match(read("features/dashboard/dashboard-page.tsx"), /<DayEditor date=\{today\} variant="home" onSaved=\{keepSaved\} onSettled=\{setLeafDay\} \/>/);
  const hook = read("components/use-prompt-offset.ts");
  assert.match(hook, /readPromptOffset\(localStorage, userId, today\)/);
  assert.match(hook, /writePromptOffset\(localStorage, userId, today, offset \+ 1\)/);
  assert.ok(!src.includes('className="prompt"'));
});

test("one primary per page outside dialogs", () => {
  assert.equal(count(read("features/dashboard/home-view.tsx"), primary), 0);
  assert.equal(count(read("features/wishlist/wishlist-page.tsx"), primary), 1);
  assert.equal(count(read("features/thoughts/thought-list-page.tsx"), primary), 0);
  assert.equal(count(read("features/thoughts/quick-capture.tsx"), /`primary \$\{styles\.save\}`/g), 1);
  const journal = read("features/journal/day-editor.tsx");
  assert.equal(count(journal, primary), 2);
  assert.match(journal, /isToday && showOnboarding && !restorePending &&/);
  assert.match(journal, /const restorePending = otherDevice\?\.date === date && otherDevice\.text !== false;/);
  assert.match(journal, /\{otherDevice\.text !== false && <button type="button" className="primary"/);
});

test("destructive confirm uses the dark red text colour", () => {
  assert.match(read("app/globals.css"), /^\.danger \{[^}]*var\(--red-text\)/m);
  const dialog = read("components/confirm-dialog.tsx");
  assert.match(dialog, /tone = "danger"/);
  assert.match(dialog, /className=\{tone === "neutral" \? "primary" : "danger"\}/);
});

test("only deletions confirm in red; other confirmations use the neutral tone", () => {
  for (const path of ["features/account/sessions-card.tsx", "features/journal/version-history-dialog.tsx", "features/settings/settings-page.tsx"]) {
    assert.match(read(path), /<ConfirmDialog[^>]*?tone="neutral"/, path);
  }
  for (const [path, label] of [["features/journal/version-history-dialog.tsx", "Delete history"], ["features/thoughts/thought-types-dialog.tsx", "Delete type"], ["features/wishlist/wishlist-page.tsx", "Delete item"], ["components/app-shell.tsx", "Sign out and delete unsaved writing"]]) {
    const src = read(path);
    const at = src.indexOf(`confirmLabel="${label}"`);
    assert.ok(at > 0, label);
    const call = src.slice(src.lastIndexOf("<ConfirmDialog", at), src.indexOf("/>", at));
    assert.ok(!call.includes("tone="), label);
  }
});

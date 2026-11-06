import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the worker is registered in production only", () => {
  const worker = read("components/service-worker.tsx");
  assert.ok(worker.includes('navigator.serviceWorker.register("/sw.js")'));
  assert.ok(worker.includes('process.env.NODE_ENV === "production"'));
  assert.ok(read("app/layout.tsx").includes("<ServiceWorker />"));
  assert.ok(!read("app/manifest.ts").includes("No service worker"));
});

test("AC-17: both editors label Offline in the footer only, never in the toast", () => {
  for (const file of ["features/journal/journal-page.tsx", "features/thoughts/thought-editor-page.tsx"]) {
    const source = read(file);
    assert.ok(source.includes("Can't reach Daybook. Kept on this device, will retry"), file);
    assert.doesNotMatch(source, /setStatus\([^\n]*Offline/, file);
  }
});

test("AC-18: the hook adopts session drafts before creating the saver and retries on reconnect", () => {
  const source = read("features/journal/use-autosave.ts");
  const adopt = source.indexOf("adoptSessionDraft(draftKey, sessionStorage, localStorage)");
  assert.ok(adopt > source.indexOf("useEffect("));
  assert.ok(adopt < source.indexOf("createAutosaver("));
  assert.match(source, /const (\w+) = watchReconnect\(/);
  const stop = source.match(/const (\w+) = watchReconnect\(/)![1];
  assert.match(source, new RegExp(`return \\(\\) => \\{ ${stop}\\(\\);`));
});

test("AC-19: sign-out confirms before deleting drafts and account deletion clears them", () => {
  const shell = read("components/app-shell.tsx");
  for (const text of ['confirmLabel="Sign out and delete unsaved writing"', "signOutDevice(", "Unsaved writing on this device:", "pendingDraftLinks("]) {
    assert.ok(shell.includes(text), text);
  }
  assert.doesNotMatch(shell, /finally\s*\{[^}]*location\.assign\("\/sign-in"\)/);
  const account = read("features/account/account-page.tsx");
  const deleted = account.indexOf('"/api/account", "DELETE"');
  const cleared = account.indexOf("userDraftKeys(");
  assert.ok(deleted >= 0 && deleted < cleared && cleared < account.indexOf('location.assign("/sign-up")'));
});

test("AC-39: deleting a thought or restoring a backup removes obsolete drafts", () => {
  for (const file of ["features/thoughts/thought-editor-page.tsx", "features/thoughts/thought-list-page.tsx"]) {
    const source = read(file);
    const deleted = source.indexOf('method: "DELETE"');
    assert.ok(deleted >= 0 && source.indexOf("removeDraft(", deleted) > deleted, file);
  }
  const settings = read("features/settings/settings-page.tsx");
  const restored = settings.indexOf("(counts) =>");
  assert.ok(restored >= 0 && settings.indexOf("userDraftKeys(", restored) > restored);
  assert.ok(settings.includes("unsaved writing on this device will be deleted"));
});

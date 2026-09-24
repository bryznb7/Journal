const app = globalThis.document?.querySelector('#app');
const status = globalThis.document?.querySelector('#status');
const primaryNav = globalThis.document?.querySelector('#primary-nav');
const navToggle = globalThis.document?.querySelector('#nav-toggle');
let autosaver;
let wishlistFilter = 'all';
let authentication;
let currentSettings = { appearanceMode: 'system', accentColor: 'green' };

function hasCurrentIdentity(identity = authentication) {
  return !identity || (identity === authentication && !identity.invalidated && identity.clerk.user?.id === identity.userId);
}

function invalidateAuthentication() {
  if (!authentication) return;
  authentication.invalidated = true;
  authentication.unsubscribe?.();
  autosaver?.cancel();
  autosaver = undefined;
  app?.replaceChildren();
}

export function redirectToSignIn(config) {
  sessionStorage.setItem('daybook:return-hash', location.hash || '#/dashboard');
  const signInUrl = new URL(config.signInUrl);
  signInUrl.searchParams.set('redirect_url', location.href);
  location.assign(signInUrl);
}

async function loadClerk(config) {
  const script = document.createElement('script');
  script.src = `${config.frontendApiUrl}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`;
  script.crossOrigin = 'anonymous';
  script.dataset.clerkPublishableKey = config.publishableKey;
  const loaded = new Promise((resolve, reject) => {
    script.addEventListener('load', resolve, { once: true });
    script.addEventListener('error', () => reject(new Error('Unable to load sign-in.')), { once: true });
  });
  document.head.append(script);
  await loaded;
  return globalThis.Clerk;
}

export async function initializeAuthentication(config, clerk, controls = {
  accountMenuButton: document.querySelector('#account-menu-button'),
  accountMenu: document.querySelector('#account-menu'),
  accountLink: document.querySelector('#account-link'),
  accountName: document.querySelector('#account-name'),
  accountEmail: document.querySelector('#account-email'),
  accountAvatarImages: document.querySelectorAll('[data-account-avatar-image]'),
  accountAvatarInitials: document.querySelectorAll('[data-account-avatar-initial]'),
  signOut: document.querySelector('#sign-out')
}) {
  invalidateAuthentication();
  await clerk.load();
  if (!clerk.isSignedIn || !clerk.user?.id) {
    redirectToSignIn(config);
    return false;
  }
  const identity = authentication = { clerk, config, userId: clerk.user.id };
  identity.unsubscribe = clerk.addListener(({ user }) => {
    if (user?.id === identity.userId) return;
    invalidateAuthentication();
    location.reload();
  });
  const name = clerk.user.firstName || clerk.user.fullName?.split(/\s+/)[0] || 'there';
  const email = clerk.user.primaryEmailAddress?.emailAddress ?? '';
  controls.accountLink.href = '#/account';
  controls.accountLink.setAttribute?.('aria-label', `Account for ${name}`);
  if (controls.accountName) controls.accountName.textContent = name;
  if (controls.accountEmail) controls.accountEmail.textContent = email;
  for (const image of controls.accountAvatarImages ?? []) {
    image.hidden = !clerk.user.imageUrl;
    image.src = clerk.user.imageUrl ?? '';
  }
  for (const initial of controls.accountAvatarInitials ?? []) {
    initial.hidden = Boolean(clerk.user.imageUrl);
    initial.textContent = name.slice(0, 1).toUpperCase();
  }
  controls.accountLink.hidden = false;
  if (controls.accountMenuButton) controls.accountMenuButton.hidden = false;
  controls.signOut.hidden = false;
  controls.accountLink.addEventListener?.('click', () => controls.accountMenu?.hidePopover?.());
  controls.signOut.addEventListener('click', async () => {
    invalidateAuthentication();
    await clerk.signOut();
    redirectToSignIn(config);
  });
  return true;
}

function systemPrefersDark() {
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function nextAppearanceMode(appearanceMode, prefersDark = systemPrefersDark()) {
  const visibleMode = appearanceMode === 'system' ? (prefersDark ? 'dark' : 'light') : appearanceMode;
  return visibleMode === 'dark' ? 'light' : 'dark';
}

function syncThemeToggle() {
  const toggle = document.querySelector('#topbar-theme');
  if (!toggle) return;
  const nextMode = nextAppearanceMode(currentSettings.appearanceMode);
  toggle.textContent = nextMode === 'dark' ? '☾' : '☼';
  toggle.setAttribute('aria-label', `Switch to ${nextMode} mode`);
}

export function applySettings(settings) {
  currentSettings = { ...currentSettings, ...settings };
  document.documentElement.dataset.theme = currentSettings.appearanceMode;
  document.documentElement.dataset.accent = currentSettings.accentColor;
  syncThemeToggle();
}

function setupThemeToggle() {
  const toggle = document.querySelector('#topbar-theme');
  if (!toggle) return;
  toggle.addEventListener('click', async () => {
    const previous = currentSettings;
    const next = { ...previous, appearanceMode: nextAppearanceMode(previous.appearanceMode) };
    toggle.disabled = true;
    applySettings(next);
    try {
      applySettings(await api('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) }));
      setStatus('Appearance saved.');
    } catch (error) {
      applySettings(previous);
      setStatus(error.message, 'error');
    } finally {
      toggle.disabled = false;
    }
  });
}

export function setupGlobalSearch() {
  const search = document.querySelector('#global-search');
  const results = document.querySelector('#search-results');
  let timer;
  let controller;
  const close = () => {
    clearTimeout(timer);
    controller?.abort();
    results.replaceChildren();
    results.hidden = true;
    search.setAttribute('aria-expanded', 'false');
  };
  search.addEventListener('input', () => {
    close();
    const query = search.value.trim();
    if (!query) return;
    controller = new AbortController();
    const { signal } = controller;
    timer = setTimeout(async () => {
      try {
        const groups = await api(`/api/search?q=${encodeURIComponent(query)}`, { signal });
        if (signal.aborted) return;
        for (const [key, title] of [['journal', 'Journal'], ['thoughts', 'Thoughts'], ['wishlist', 'Wishlist']]) {
          if (!groups[key].length) continue;
          const section = element('section');
          const list = element('ul');
          section.append(element('h3', { text: title }), list);
          for (const item of groups[key]) {
            const href = key === 'journal' ? `#/journal/${item.date}` : key === 'thoughts' ? `#/thoughts/${item.id}` : `#/wishlist?item=${item.id}`;
            const link = element('a', { attributes: { href } });
            link.append(element('strong', { text: key === 'journal' ? item.date : key === 'thoughts' ? thoughtLabel(item) : item.title }), element('span', { text: (item.content ?? item.notes ?? '').slice(0, 160) }));
            link.addEventListener('click', (event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              location.hash = href;
              close();
              search.focus();
            });
            const row = element('li');
            row.append(link);
            list.append(row);
          }
          results.append(section);
        }
        if (!results.children.length) results.append(element('p', { text: 'No matches found.', attributes: { role: 'status' } }));
      } catch (error) {
        if (signal.aborted) return;
        results.replaceChildren(element('p', { text: error.message, attributes: { role: 'alert' } }));
      }
      results.hidden = false;
      search.setAttribute('aria-expanded', 'true');
    }, 250);
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !results.hidden) {
      event.preventDefault();
      results.querySelector('a')?.focus();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (!results.hidden || document.activeElement === search)) {
      close();
      search.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (event.target !== search && !results.contains(event.target)) close();
  });
  document.addEventListener('focusin', (event) => {
    if (event.target !== search && !results.contains(event.target)) close();
  });
  window.addEventListener('hashchange', close);
}

export function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const dailyPrompts = [
  'What gave you energy today?',
  'What moment would you like to remember?',
  'What surprised you today?',
  'What did you learn about yourself today?',
  'What are you grateful for right now?',
  'What felt difficult, and what helped?',
  'What deserves more of your attention?',
  'What are you looking forward to?',
  'What did you do today that mattered?',
  'What would you like to release?',
  'What made today feel meaningful?',
  'What are you carrying with you today?',
  'What would make tomorrow gentler?',
  'What is one thing you do not want to forget?'
];

export function dailyPrompt(date) {
  const day = Math.floor(new Date(`${date}T00:00:00Z`).valueOf() / 86400000);
  return dailyPrompts[((day % dailyPrompts.length) + dailyPrompts.length) % dailyPrompts.length];
}

export function journalOnboardingKey(userId = authentication?.userId ?? 'session') {
  return `daybook:${userId}:journal-onboarding-dismissed`;
}

export function lifeWeeks(birthDate, today = localDateString()) {
  const elapsed = new Date(`${today}T00:00:00Z`) - new Date(`${birthDate}T00:00:00Z`);
  return Math.min(100 * 52, Math.max(0, Math.floor(elapsed / (7 * 24 * 60 * 60 * 1000))));
}

function shiftDate(date, days) {
  const next = new Date(`${date}T00:00:00`);
  next.setDate(next.getDate() + days);
  return localDateString(next);
}

function element(name, options = {}) {
  const node = document.createElement(name);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [name, value] of Object.entries(options.attributes ?? {})) node.setAttribute(name, value);
  return node;
}

function setStatus(value, state) {
  status.textContent = value;
  status.dataset.state = state ?? value.toLowerCase().replaceAll(' ', '-');
}

export async function api(path, options = {}) {
  const identity = authentication;
  const checkIdentity = () => {
    if (!hasCurrentIdentity(identity)) throw new Error('Your account changed. Reload to continue.');
  };
  checkIdentity();
  const response = await fetch(path, options);
  const body = response.status === 204 ? null : await response.json().catch(() => ({}));
  checkIdentity();
  if (response.status === 401 && globalThis.daybookAuthConfig) {
    redirectToSignIn(globalThis.daybookAuthConfig);
    throw new Error('Sign in required. Your draft is still saved in this browser.');
  }
  if (!response.ok) throw new Error(body.error?.message ?? 'Request failed.');
  return body;
}

export function backupPreview(backup) {
  const keys = ['dailyEntries', 'thoughtTypes', 'thoughts', 'wishlistItems'];
  if (!backup || typeof backup !== 'object' || keys.some((key) => !Array.isArray(backup[key]))) throw new Error('Backup file must include all four data arrays.');
  return Object.fromEntries(keys.map((key) => [key, backup[key].length]));
}

export function createAutosaver({ draftKey, save, onStatus, delay = 700 }) {
  const identity = authentication;
  if (identity) draftKey = `daybook:${identity.userId}:${draftKey}`;
  let value = sessionStorage.getItem(draftKey) ?? '';
  let timer;
  let cancelled = false;
  let inFlight = false;
  let needsSave = false;
  let dirty = sessionStorage.getItem(draftKey) !== null;
  const active = () => !cancelled && hasCurrentIdentity(identity);
  const schedule = () => { clearTimeout(timer); timer = setTimeout(flush, delay); };
  async function flush() {
    clearTimeout(timer);
    if (!active()) return;
    if (!dirty || inFlight) { if (inFlight && dirty) needsSave = true; return; }
    const savingValue = value;
    inFlight = true;
    needsSave = false;
    onStatus('Saving');
    try {
      await save(savingValue);
      if (!active()) return;
      if (value === savingValue && sessionStorage.getItem(draftKey) === savingValue) {
        sessionStorage.removeItem(draftKey);
        dirty = false;
        onStatus('Saved securely');
      }
    } catch {
      dirty = true;
      if (active()) onStatus('Save failed');
    } finally {
      inFlight = false;
      if (active() && (needsSave || (dirty && value !== savingValue))) flush();
    }
  }
  return {
    input(nextValue) { if (!active()) return; value = nextValue; dirty = true; sessionStorage.setItem(draftKey, value); onStatus('Saving'); if (inFlight) needsSave = true; else schedule(); },
    flush,
    restore() { return active() ? sessionStorage.getItem(draftKey) : null; },
    hasPending() { return active() && (dirty || inFlight); },
    cancel() { cancelled = true; clearTimeout(timer); }
  };
}

export function thoughtLabel(thought) {
  return thought.title?.trim() || thought.content.split(/\r?\n/).find((line) => line.trim())?.trim() || 'Untitled thought';
}

export function calendarMonthDays(month) {
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid calendar month.');
  const first = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(first.valueOf()) || first.toISOString().slice(0, 7) !== month) throw new Error('Invalid calendar month.');
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1);
  last.setUTCDate(0);
  return Array.from({ length: last.getUTCDate() }, (_, index) => ({
    date: `${month}-${String(index + 1).padStart(2, '0')}`,
    day: index + 1,
    weekday: (first.getUTCDay() + index) % 7
  }));
}

function thoughtDraft(value) {
  try { return JSON.parse(value); } catch { return null; }
}

export function createThoughtSaver({ id = null, request = api, onCreated = () => {} } = {}) {
  let thoughtId = id;
  return async (value) => {
    const response = await request(thoughtId ? `/api/thoughts/${thoughtId}` : '/api/thoughts', {
      method: thoughtId ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(thoughtDraft(value))
    });
    if (!thoughtId) {
      thoughtId = response.id;
      onCreated(thoughtId);
    }
  };
}

function confirmDelete({ message, confirmText, onConfirm }) {
  const returnFocus = document.activeElement;
  const dialog = element('dialog', { attributes: { 'aria-labelledby': 'confirm-title', 'aria-describedby': 'confirm-description' } });
  const form = element('form', { className: 'dialog-form', attributes: { method: 'dialog' } });
  const actions = element('div', { className: 'dialog-actions' });
  const cancel = element('button', { text: 'Cancel', attributes: { value: 'cancel' } });
  actions.append(cancel, element('button', { text: confirmText, className: 'danger', attributes: { value: 'confirm' } }));
  form.append(element('h2', { text: 'Please confirm', attributes: { id: 'confirm-title' } }), element('p', { text: message, attributes: { id: 'confirm-description' } }), actions);
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', async () => {
    dialog.remove();
    if (returnFocus?.isConnected) returnFocus.focus();
    if (dialog.returnValue === 'confirm') {
      try { await onConfirm(); }
      catch (error) { setStatus(error.message, 'error'); }
    }
  });
  dialog.showModal();
  cancel.focus();
}

export function openWishlistDialog(item = null) {
  const returnFocus = document.activeElement;
  const dialog = element('dialog', { attributes: { 'aria-labelledby': 'wishlist-dialog-title', 'aria-describedby': 'wishlist-dialog-description' } });
  const form = element('form', { className: 'dialog-form' });
  const heading = element('h2', { text: item ? 'Edit wishlist item' : 'New wishlist item', attributes: { id: 'wishlist-dialog-title' } });
  const description = element('p', { text: 'Choose when this wish belongs, and add any detail you want to remember.', attributes: { id: 'wishlist-dialog-description' } });
  const error = element('p', { className: 'dialog-error', attributes: { role: 'alert' } });
  const titleLabel = element('label', { text: 'Title', attributes: { for: 'wishlist-title' } });
  const title = element('input', { attributes: { id: 'wishlist-title', maxlength: '200', required: '' } });
  const notesLabel = element('label', { text: 'Notes (optional)', attributes: { for: 'wishlist-notes' } });
  const notes = element('textarea', { attributes: { id: 'wishlist-notes', rows: '4' } });
  const statusLabel = element('label', { text: 'Status', attributes: { for: 'wishlist-status' } });
  const itemStatus = element('select', { attributes: { id: 'wishlist-status' } });
  for (const name of ['active', 'completed', 'dropped']) itemStatus.append(element('option', { text: name[0].toUpperCase() + name.slice(1), attributes: { value: name } }));
  const startsLabel = element('label', { text: 'Starts on', attributes: { for: 'wishlist-starts-on' } });
  const startsOn = element('input', { attributes: { id: 'wishlist-starts-on', type: 'date', required: '' } });
  const endsRow = element('div');
  const endsLabel = element('label', { text: 'Ends on', attributes: { for: 'wishlist-ends-on' } });
  const endsOn = element('input', { attributes: { id: 'wishlist-ends-on', type: 'date', required: '' } });
  const range = element('p', { className: 'wishlist-range', attributes: { 'aria-live': 'polite' } });
  const cancel = element('button', { text: 'Cancel', attributes: { type: 'button' } });
  const save = element('button', { text: item ? 'Save changes' : 'Add item', className: 'primary', attributes: { type: 'submit' } });
  const remove = element('button', { text: 'Delete item', className: 'danger', attributes: { type: 'button', hidden: '' } });
  const actions = element('div', { className: 'dialog-actions' });
  endsRow.append(endsLabel, endsOn);
  actions.append(cancel, save, remove);
  form.append(heading, description, error, titleLabel, title, notesLabel, notes, statusLabel, itemStatus, startsLabel, startsOn, endsRow, range, actions);
  dialog.append(form);
  document.body.append(dialog);
  title.value = item?.title ?? '';
  notes.value = item?.notes ?? '';
  itemStatus.value = item?.completedAt ? 'completed' : item?.droppedAt ? 'dropped' : 'active';
  startsOn.value = item?.startsOn ?? localDateString();
  endsOn.value = item?.endsOn ?? startsOn.value;
  const updateRange = () => {
    endsOn.min = startsOn.value;
    range.textContent = startsOn.value && endsOn.value ? `Range: ${startsOn.value} to ${endsOn.value}` : 'Choose a start and end date.';
  };
  updateRange();
  startsOn.addEventListener('change', updateRange);
  endsOn.addEventListener('change', updateRange);
  cancel.addEventListener('click', () => dialog.close());
  remove.hidden = !item;
  remove.addEventListener('click', () => {
    dialog.close();
    confirmDelete({
      message: `Delete ${item.title}? This cannot be undone.`, confirmText: 'Delete item',
      onConfirm: async () => {
        try { await api(`/api/wishlist/${item.id}`, { method: 'DELETE' }); await renderWishlist(); }
        catch (requestError) { setStatus(requestError.message, 'error'); }
      }
    });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    const terminal = itemStatus.value;
    const payload = {
      title: title.value, notes: notes.value, category: item?.category ?? 'Uncategorized', progress: item?.progress ?? 0,
      startsOn: startsOn.value, endsOn: endsOn.value,
      completedAt: terminal === 'completed' ? item?.completedAt ?? new Date().toISOString() : null,
      droppedAt: terminal === 'dropped' ? item?.droppedAt ?? new Date().toISOString() : null
    };
    save.disabled = true;
    try {
      const saved = await api(item ? `/api/wishlist/${item.id}` : '/api/wishlist', { method: item ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      dialog.close();
      await renderWishlist(`wishlist-item-${saved.id ?? item?.id}`);
    } catch (requestError) {
      error.textContent = requestError.message;
      save.disabled = false;
    }
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (returnFocus?.isConnected) returnFocus.focus();
  });
  dialog.showModal();
  title.focus();
}

export async function renderWishlist(focusId = null) {
  const heading = element('h2', { text: 'Wishlist', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Keep the things you hope to do close, without turning them into obligations.', className: 'page-intro' });
  const add = element('button', { text: 'Add item', className: 'primary', attributes: { type: 'button' } });
  const tabs = element('div', { className: 'wishlist-tabs', attributes: { role: 'tablist', 'aria-label': 'Wishlist status' } });
  const list = element('section', { className: 'wishlist-list', attributes: { id: 'wishlist-panel', role: 'tabpanel', tabindex: '0' } });
  app.replaceChildren(heading, intro, add, tabs, list);
  add.addEventListener('click', () => openWishlistDialog());
  try {
    const items = await api('/api/wishlist');
    if (!list.isConnected) return;
    const params = new URLSearchParams(location.hash.split('?')[1]);
    const selectedQuery = params.get('item');
    const selectedItem = items.find((item) => String(item.id) === selectedQuery)?.id;
    if (selectedQuery !== null) wishlistFilter = 'all';
    const matches = (item, filter) => filter === 'all' || (filter === 'active' ? ['active', 'upcoming', 'overdue'].includes(item.state) : item.state === filter);
    const tabButtons = [];
    for (const [filter, label] of [['all', 'All'], ['active', 'Active'], ['complete', 'Completed'], ['dropped', 'Dropped']]) {
      const selected = wishlistFilter === filter;
      const button = element('button', { text: `${label} (${items.filter((item) => matches(item, filter)).length})`, attributes: { type: 'button', id: `wishlist-filter-${filter}`, role: 'tab', 'aria-selected': String(selected), 'aria-controls': 'wishlist-panel', tabindex: selected ? '0' : '-1' } });
      button.addEventListener('click', () => { wishlistFilter = filter; return renderWishlist(`wishlist-filter-${filter}`); });
      button.addEventListener('keydown', (event) => {
        const index = tabButtons.indexOf(button);
        const next = event.key === 'ArrowRight' ? (index + 1) % 4 : event.key === 'ArrowLeft' ? (index + 3) % 4 : event.key === 'Home' ? 0 : event.key === 'End' ? 3 : null;
        if (next === null) return;
        event.preventDefault();
        tabButtons[next].focus();
        tabButtons[next].click();
      });
      tabButtons.push(button);
      tabs.append(button);
    }
    list.setAttribute('aria-labelledby', `wishlist-filter-${wishlistFilter}`);
    for (const item of items.filter((item) => matches(item, wishlistFilter))) {
        const state = item.state === 'complete' ? 'Completed' : item.state[0].toUpperCase() + item.state.slice(1);
        const checkbox = element('input', { attributes: { type: 'checkbox', 'aria-label': `Mark ${item.title} ${item.completedAt ? 'incomplete' : 'complete'}` } });
        const checkControl = element('label', { className: 'check-control' });
        checkControl.append(checkbox);
        checkbox.checked = Boolean(item.completedAt);
        const edit = element('button', { text: 'Edit', attributes: { type: 'button' } });
        const drop = element('button', { text: item.droppedAt ? 'Restore' : 'Drop', attributes: { type: 'button' } });
        const remove = element('button', { text: 'Delete', className: 'danger', attributes: { type: 'button' } });
        const row = element('article', { className: `wishlist-card wishlist-${item.state}`, attributes: { id: `wishlist-item-${item.id}`, tabindex: '-1', 'aria-labelledby': `wishlist-heading-${item.id}` } });
        const cardHeading = element('div', { className: 'wishlist-card-heading' });
        const actions = element('div', { className: 'wishlist-actions' });
        const achieved = item.completedAt ? ` · Achieved on ${new Date(item.completedAt).toLocaleDateString()}` : '';
        const dateOptions = { year: 'numeric', month: 'short', day: 'numeric' };
        const dateRange = [item.startsOn, item.endsOn].map((date) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, dateOptions)).join(' – ');
        cardHeading.append(checkControl, element('h3', { text: item.title, attributes: { id: `wishlist-heading-${item.id}` } }));
        actions.append(edit, drop, remove);
        row.append(cardHeading, element('p', { text: item.notes, className: 'wishlist-notes' }), element('p', { text: `${dateRange}${achieved}`, className: 'wishlist-meta' }), element('p', { text: state, className: 'wishlist-state' }), actions);
        const update = async (changes) => {
          await api(`/api/wishlist/${item.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: item.title, notes: item.notes, category: item.category, progress: item.progress, startsOn: item.startsOn, endsOn: item.endsOn, completedAt: item.completedAt, droppedAt: item.droppedAt, ...changes }) });
          await renderWishlist(`wishlist-item-${item.id}`);
        };
        checkbox.addEventListener('change', async () => {
          checkbox.disabled = true;
          try {
            await update({ completedAt: checkbox.checked ? new Date().toISOString() : null, droppedAt: null });
          } catch (requestError) {
            checkbox.checked = !checkbox.checked;
            checkbox.disabled = false;
            setStatus(requestError.message, 'error');
          }
        });
        edit.addEventListener('click', () => openWishlistDialog(item));
        drop.addEventListener('click', async () => {
          drop.disabled = true;
          try { await update({ droppedAt: item.droppedAt ? null : new Date().toISOString(), completedAt: null }); }
          catch (requestError) { drop.disabled = false; setStatus(requestError.message, 'error'); }
        });
        remove.addEventListener('click', () => confirmDelete({
          message: `Delete ${item.title}? This cannot be undone.`, confirmText: 'Delete item',
          onConfirm: async () => { await api(`/api/wishlist/${item.id}`, { method: 'DELETE' }); await renderWishlist(`wishlist-filter-${wishlistFilter}`); }
        }));
        list.append(row);
    }
    if (!list.children.length) list.append(element('p', { text: items.length ? 'No items in this view.' : 'No wishlist items yet.' }));
    const focus = selectedItem ? app.querySelector(`#wishlist-item-${selectedItem}`) : focusId ? app.querySelector(`#${focusId}`) ?? app.querySelector(`#wishlist-filter-${wishlistFilter}`) : heading;
    (focus ?? heading).focus();
    if (selectedQuery !== null || params.get('new') === '1') history.replaceState(null, '', '#/wishlist');
    if (params.get('new') === '1') { add.focus(); openWishlistDialog(); }
  } catch (error) {
    list.replaceChildren(element('p', { text: error.message, attributes: { role: 'alert' } }));
    heading.focus();
  }
}

export async function renderMemories() {
  const heading = element('h2', { text: 'Memories', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Your days and thoughts, kept together.' });
  const timeline = element('div', { className: 'memories-timeline', attributes: { 'aria-busy': 'false' } });
  const controls = element('div', { className: 'memories-controls' });
  const loadButton = element('button', { text: 'Load older memories', attributes: { type: 'button' } });
  const error = element('p', { className: 'memories-error', attributes: { role: 'alert' } });
  const groups = new Map();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let cursor = null;

  function group(item) {
    let value = groups.get(item.occurredOn);
    if (value) return value;
    const section = element('section', { className: 'memory-day', attributes: { 'aria-labelledby': `memory-day-${item.occurredOn}` } });
    const label = new Date(`${item.occurredOn}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const title = element('h3', { text: label, attributes: { id: `memory-day-${item.occurredOn}`, tabindex: '-1' } });
    section.append(title);
    timeline.append(section);
    value = { section, title };
    groups.set(item.occurredOn, value);
    return value;
  }

  function appendItem(item) {
    const link = element('a', { className: `memory-card memory-${item.kind}`, attributes: { href: item.kind === 'journal' ? `#/journal/${item.date}` : `#/thoughts/${item.id}` } });
    link.append(
      element('span', { text: item.kind === 'journal' ? 'Journal' : item.typeName, className: 'memory-kind' }),
      element('strong', { text: item.kind === 'journal' ? `${item.wordCount} ${item.wordCount === 1 ? 'word' : 'words'}` : thoughtLabel({ ...item, content: item.excerpt }) }),
      element('p', { text: item.excerpt })
    );
    if (item.kind === 'thought') link.append(element('time', { text: new Date(item.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), attributes: { datetime: item.createdAt } }));
    const destination = group(item);
    destination.section.append(link);
    return { title: destination.title, link };
  }

  async function load() {
    timeline.setAttribute('aria-busy', 'true');
    loadButton.disabled = true;
    loadButton.textContent = 'Loading older memories…';
    error.textContent = '';
    try {
      const query = new URLSearchParams({ timeZone });
      if (cursor) query.set('cursor', cursor);
      const page = await api(`/api/memories?${query}`);
      let firstNewFocus = null;
      for (const item of page.items) {
        const existingGroup = groups.has(item.occurredOn);
        const appended = appendItem(item);
        firstNewFocus ??= existingGroup ? appended.link : appended.title;
      }
      cursor = page.nextCursor;
      if (cursor) loadButton.textContent = 'Load older memories';
      else {
        const returnFocus = document.activeElement === loadButton;
        loadButton.remove();
        if (!page.items.length && !groups.size) {
          const empty = element('section', { className: 'memories-empty' });
          empty.append(element('h3', { text: 'Your memories will gather here.' }), element('p', { text: 'Write about today or capture a thought to begin.' }));
          const journalLink = element('a', { text: 'Write today', attributes: { href: `#/journal/${localDateString()}` } });
          const thoughtLink = element('a', { text: 'Capture a thought', attributes: { href: '#/thoughts/new' } });
          empty.append(journalLink, thoughtLink);
          timeline.append(empty);
        } else if (firstNewFocus && returnFocus) firstNewFocus.focus();
      }
    } catch (caught) {
      error.textContent = caught.message;
      loadButton.textContent = 'Retry';
      setStatus('Unable to load memories.', 'error');
    } finally {
      timeline.setAttribute('aria-busy', 'false');
      loadButton.disabled = false;
    }
  }

  loadButton.addEventListener('click', load);
  controls.append(error, loadButton);
  app.replaceChildren(heading, intro, timeline, controls);
  await load();
  if (heading.isConnected) heading.focus();
}

export async function renderDashboard() {
  const today = localDateString();
  const month = today.slice(0, 7);
  const heading = element('h2', { text: 'Dashboard', attributes: { tabindex: '-1' } });
  const hero = element('section', { className: 'life-weeks-hero', attributes: { 'aria-labelledby': 'dashboard-heading' } });
  const heroCopy = element('div', { className: 'life-weeks-copy' });
  heading.setAttribute('id', 'dashboard-heading');
  heroCopy.append(heading, element('p', { text: 'Your day, in context.' }));
  hero.append(heroCopy);
  const layout = element('div', { className: 'dashboard-layout' });
  const summary = element('aside', { className: 'dashboard-summary', attributes: { 'aria-label': 'Writing summary' } });
  const streakCard = element('section', { className: 'journal-streak-card' });
  const streak = element('strong', { className: 'journal-streak-value' });
  const streakCopy = element('p', { className: 'journal-streak-copy' });
  const stats = element('section', { className: 'journal-month-card', attributes: { 'aria-label': 'Monthly writing statistics' } });
  const main = element('section', { className: 'dashboard-main' });
  const quickActions = element('section', { className: 'dashboard-card dashboard-quick-actions' });
  quickActions.append(element('h3', { text: 'Quick actions' }));
  for (const [text, hint, href, icon] of [['New entry', 'Start writing', `#/journal/${today}`, '▧'], ['Add thought', 'Capture an idea', '#/thoughts/new', '◉'], ['Add to wishlist', 'Save for later', '#/wishlist?new=1', '♡'], ['Settings', 'Customize app', '#/settings', '⚙']]) {
    const action = element('a', { className: 'journal-quick-action', attributes: { href } });
    action.append(element('span', { text: icon, className: 'journal-action-icon', attributes: { 'aria-hidden': 'true' } }), element('strong', { text }), element('small', { text: hint }));
    quickActions.append(action);
  }
  const recent = element('section', { className: 'dashboard-card recent-thoughts' });
  const wishlist = element('section', { className: 'dashboard-card wishlist-progress' });
  streakCard.append(element('h3', { text: 'Writing streak' }), streak, streakCopy);
  summary.append(streakCard, stats);
  main.append(quickActions, recent);
  layout.append(summary, main, wishlist);
  app.replaceChildren(hero, layout);
  try {
    const dashboard = await api(`/api/dashboard?month=${month}`);
    if (!heading.isConnected) return;
    if (dashboard.birthDate) {
      const livedWeeks = lifeWeeks(dashboard.birthDate, today);
      const details = element('div', { className: 'life-weeks-details' });
      details.append(
        element('strong', { text: 'Life in weeks', className: 'life-weeks-title' }),
        element('span', { text: `${livedWeeks.toLocaleString()} of 5,200 weeks`, className: 'life-weeks-count' }),
        element('span', { text: 'Each dot represents one week.', className: 'life-weeks-legend' }),
        element('span', { text: 'Mint marks weeks lived. Gold marks this week.', className: 'life-weeks-legend' })
      );
      heroCopy.append(details);
      const grid = element('div', { className: 'life-weeks-grid', attributes: { role: 'img', 'aria-label': `${livedWeeks} weeks lived` } });
      for (let week = 0; week < 52; week += 1) {
        for (let year = 0; year < 100; year += 1) {
          const index = year * 52 + week;
          grid.append(element('span', { className: `life-week${index < livedWeeks ? ' is-lived' : ''}${index === livedWeeks - 1 ? ' is-current' : ''}${year && year % 10 === 0 ? ' is-decade' : ''}`, attributes: { 'aria-hidden': 'true' } }));
        }
      }
      hero.append(grid);
    } else {
      heroCopy.append(element('a', { text: 'Add your birth date to see your life in weeks.', className: 'journal-view-link', attributes: { href: '#/settings' } }));
    }
    streak.textContent = dashboard.streak.count ? `${dashboard.streak.count} days` : 'Start today';
    streakCopy.textContent = dashboard.streak.count ? 'Keep the momentum going!' : 'Your next entry starts the rhythm.';
    const monthName = new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    stats.replaceChildren(element('h3', { text: monthName }));
    const numbers = element('dl');
    for (const [label, value] of [['Days written', dashboard.month.daysWritten], ['Words written', dashboard.month.wordsWritten], ['Month completion', `${dashboard.month.completionPercent}%`]]) {
      const row = element('div');
      row.append(element('dt', { text: label }), element('dd', { text: value }));
      numbers.append(row);
    }
    stats.append(numbers);
    recent.replaceChildren(element('h3', { text: 'Recent thoughts' }));
    for (const thought of dashboard.recentThoughts) {
      const link = element('a', { className: 'journal-recent-thought', attributes: { href: `#/thoughts/${thought.id}` } });
      link.append(element('span', { text: '◉', className: 'journal-thought-icon', attributes: { 'aria-hidden': 'true' } }), element('strong', { text: thoughtLabel(thought) }), element('time', { text: new Date(thought.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }));
      recent.append(link);
    }
    if (!dashboard.recentThoughts.length) recent.append(element('p', { text: 'Your next idea can start here.' }));
    recent.append(element('a', { text: 'View all thoughts', className: 'journal-view-link', attributes: { href: '#/thoughts' } }));
    const summary = dashboard.wishlist;
    const overview = element('dl', { className: 'dashboard-wishlist-summary' });
    for (const [label, value] of [['Active', summary.active], ['Completed', summary.completed], ['Dropped', summary.dropped]]) {
      const row = element('div');
      row.append(element('dt', { text: label }), element('dd', { text: value }));
      overview.append(row);
    }
    wishlist.replaceChildren(element('h3', { text: 'Wishlist' }), overview, element('a', { text: 'View wishlist', className: 'journal-view-link', attributes: { href: '#/wishlist' } }));
  } catch (error) {
    setStatus('Unable to refresh dashboard.', 'error');
    app.replaceChildren(element('p', { text: error.message }));
  }
  heading.focus();
}

export async function renderJournal(date) {
  let editorSaver;
  const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDateString();
  const isToday = selectedDate === localDateString();
  const onboardingKey = isToday ? journalOnboardingKey() : null;
  const heading = element('h2', { text: 'Journal', className: 'journal-page-heading', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'A quiet place for whatever today holds.', className: 'page-intro journal-page-intro' });
  const layout = element('div', { className: 'journal-layout' });
  const dateRail = element('aside', { className: 'journal-left-rail', attributes: { 'aria-label': 'Journal calendar' } });
  const calendarCard = element('section', { className: 'journal-calendar-card' });
  const calendarHeader = element('div', { className: 'journal-calendar-header' });
  const monthHeading = element('h3');
  const monthControls = element('div', { className: 'journal-calendar-controls' });
  const previousMonth = element('button', { text: '‹', className: 'journal-icon-button', attributes: { type: 'button', 'aria-label': 'Previous month' } });
  const nextMonth = element('button', { text: '›', className: 'journal-icon-button', attributes: { type: 'button', 'aria-label': 'Next month' } });
  const monthLabel = element('label', { text: 'Calendar month', className: 'visually-hidden', attributes: { for: 'journal-month' } });
  const month = element('input', { className: 'journal-month-input', attributes: { id: 'journal-month', type: 'month', value: selectedDate.slice(0, 7) } });
  const weekdays = element('div', { className: 'calendar-weekdays', attributes: { 'aria-hidden': 'true' } });
  for (const day of ['S', 'M', 'T', 'W', 'T', 'F', 'S']) weekdays.append(element('span', { text: day }));
  const markedDays = element('div', { className: 'calendar-days', attributes: { role: 'group' } });
  const writingSurface = element('section', { className: 'writing-surface journal-editor-card', attributes: { 'aria-labelledby': 'journal-prompt' } });
  const editorHeader = element('div', { className: 'journal-editor-header' });
  const editorDate = element('h3', { text: new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }) });
  const editorControls = element('div', { className: 'journal-editor-controls' });
  const previous = element('button', { text: '‹', className: 'journal-icon-button', attributes: { type: 'button', 'aria-label': 'Previous day' } });
  const today = element('button', { text: 'Today', attributes: { type: 'button' } });
  const calendar = element('button', { text: '⋮', className: 'journal-icon-button', attributes: { type: 'button', 'aria-label': 'Choose calendar month' } });
  const guidance = isToday ? element('div', { className: 'journal-guidance' }) : null;
  const onboardingSlot = isToday ? element('div') : null;
  const promptHeading = isToday ? element('h4', { text: 'Today’s reflection', attributes: { id: 'daily-prompt-heading' } }) : null;
  const promptCard = isToday ? element('section', { className: 'journal-daily-prompt', attributes: { 'aria-labelledby': 'daily-prompt-heading' } }) : null;
  const label = element('label', { text: 'What’s on your mind today?', className: 'journal-editor-prompt', attributes: { id: 'journal-prompt', for: 'journal-content' } });
  const textarea = element('textarea', { attributes: { id: 'journal-content', rows: '16' } });
  const words = element('p', { className: 'word-count' });
  const editorFooter = element('div', { className: 'editor-footer journal-editor-toolbar' });
  const save = element('button', { text: 'Save entry', className: 'primary journal-save-button', attributes: { type: 'button' } });
  const retry = element('button', { text: 'Retry save', attributes: { type: 'button', hidden: '' } });
  monthControls.append(previousMonth, nextMonth);
  calendarHeader.append(monthHeading, monthControls);
  calendarCard.append(calendarHeader, monthLabel, month, weekdays, markedDays);
  dateRail.append(calendarCard);
  editorControls.append(previous, today, calendar);
  editorHeader.append(editorDate, editorControls);
  editorFooter.append(words, save, retry);
  writingSurface.append(editorHeader);
  if (guidance) {
    promptCard.append(promptHeading, element('p', { text: dailyPrompt(selectedDate) }));
    guidance.append(onboardingSlot, promptCard);
    writingSurface.append(guidance);
    const nextMidnight = new Date();
    nextMidnight.setHours(24, 0, 0, 0);
    setTimeout(() => { if (guidance.isConnected) guidance.remove(); }, nextMidnight - new Date());
  }
  writingSurface.append(label, textarea, editorFooter, element('p', { text: 'You don’t have to make it perfect. Just make it yours.', className: 'journal-editor-note' }));
  layout.append(dateRail, writingSurface);
  app.replaceChildren(heading, intro, layout);
  const updateWords = () => { const count = textarea.value.trim() ? textarea.value.trim().split(/\s+/).length : 0; words.textContent = `${count} words`; };
  const showMonth = (entries, selectedMonth) => {
    const dates = new Set(entries);
    const days = calendarMonthDays(selectedMonth);
    monthHeading.textContent = new Date(`${selectedMonth}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const cells = [];
    for (let index = 0; index < days[0].weekday; index += 1) cells.push(element('span', { className: 'calendar-spacer', attributes: { 'aria-hidden': 'true' } }));
    for (const day of days) {
      const hasEntry = dates.has(day.date);
      const attributes = { type: 'button', 'aria-label': `${day.date}${hasEntry ? ', journal entry' : ''}` };
      if (day.date === selectedDate) attributes['aria-current'] = 'date';
      const button = element('button', { text: day.day, className: `calendar-day${hasEntry ? ' has-entry' : ''}`, attributes });
      button.addEventListener('click', () => { location.hash = `#/journal/${day.date}`; });
      cells.push(button);
    }
    markedDays.setAttribute('aria-label', `Journal dates for ${selectedMonth}`);
    markedDays.replaceChildren(...cells);
  };
  const refreshMonth = async () => {
    const selectedMonth = month.value;
    try {
      const dates = await api(`/api/journal/month/${selectedMonth}`);
      if (!textarea.isConnected || month.value !== selectedMonth) return;
      showMonth(dates, selectedMonth);
    } catch { setStatus('Unable to refresh calendar.', 'error'); }
  };
  try {
    const [entry, dates, journalStatus] = await Promise.all([
      api(`/api/journal/${selectedDate}`),
      api(`/api/journal/month/${month.value}`),
      isToday ? api('/api/journal/status').catch(() => null) : null
    ]);
    if (!textarea.isConnected) return;
    if (journalStatus?.hasEntries === false && !sessionStorage.getItem(onboardingKey)) {
      const welcome = element('section', { className: 'journal-onboarding', attributes: { 'aria-labelledby': 'journal-onboarding-heading' } });
      const welcomeActions = element('div', { className: 'journal-onboarding-actions' });
      const startWriting = element('button', { text: 'Start writing', className: 'primary', attributes: { type: 'button' } });
      const dismiss = element('button', { text: 'Not now', attributes: { type: 'button' } });
      welcomeActions.append(startWriting, dismiss);
      welcome.append(
        element('h4', { text: 'Welcome to Daybook', attributes: { id: 'journal-onboarding-heading' } }),
        element('p', { text: 'Begin with one honest line. Your journal can grow from there.' }),
        welcomeActions
      );
      onboardingSlot.append(welcome);
      startWriting.addEventListener('click', () => textarea.focus());
      dismiss.addEventListener('click', () => {
        sessionStorage.setItem(onboardingKey, '1');
        welcome.remove();
        textarea.focus();
      });
    }
    editorSaver = autosaver = createAutosaver({
      draftKey: `journal:${selectedDate}`,
      save: async (content) => {
        await api(`/api/journal/${selectedDate}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content }) });
        if (content.trim()) onboardingSlot?.replaceChildren();
        await refreshMonth();
      },
      onStatus: (value) => { setStatus(value); retry.hidden = value !== 'Save failed'; }
    });
    const draft = editorSaver.restore();
    textarea.value = draft ?? entry.content;
    if (draft !== null) { setStatus('Save failed'); retry.hidden = false; }
    showMonth(dates, month.value);
    updateWords();
  } catch (error) {
    setStatus('Save failed');
    app.replaceChildren(element('p', { text: error.message }));
    return;
  }
  textarea.addEventListener('input', () => { updateWords(); editorSaver.input(textarea.value); });
  retry.addEventListener('click', () => editorSaver.flush());
  save.addEventListener('click', () => editorSaver.flush());
  previous.addEventListener('click', () => { location.hash = `#/journal/${shiftDate(selectedDate, -1)}`; });
  today.addEventListener('click', () => { location.hash = `#/journal/${localDateString()}`; });
  calendar.addEventListener('click', () => (month.showPicker?.() ?? month.focus()));
  previousMonth.addEventListener('click', () => { const next = new Date(`${month.value}-01T00:00:00`); next.setMonth(next.getMonth() - 1); month.value = localDateString(next).slice(0, 7); refreshMonth(); });
  nextMonth.addEventListener('click', () => { const next = new Date(`${month.value}-01T00:00:00`); next.setMonth(next.getMonth() + 1); month.value = localDateString(next).slice(0, 7); refreshMonth(); });
  month.addEventListener('change', refreshMonth);
  heading.focus();
}

export async function renderThoughtList({ query = '', typeId = '' } = {}) {
  const heading = element('h2', { text: 'Thoughts', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'A place for the ideas that deserve a little room.', className: 'page-intro' });
  const toolbar = element('div', { className: 'thought-toolbar' });
  const searchField = element('div');
  const searchLabel = element('label', { text: 'Search thoughts', attributes: { for: 'thought-search' } });
  const search = element('input', { attributes: { id: 'thought-search', type: 'search', value: query } });
  const typeField = element('div');
  const typeLabel = element('label', { text: 'Thought type', attributes: { for: 'thought-type-filter' } });
  const filter = element('select', { attributes: { id: 'thought-type-filter' } });
  const newThought = element('button', { text: 'New thought', className: 'primary', attributes: { type: 'button' } });
  const list = element('ul', { className: 'thought-list' });
  searchField.append(searchLabel, search);
  typeField.append(typeLabel, filter);
  toolbar.append(searchField, typeField, newThought);
  app.replaceChildren(heading, intro, toolbar, list);
  try {
    const types = await api('/api/thought-types');
    filter.append(element('option', { text: 'All types', attributes: { value: '' } }));
    for (const type of types) filter.append(element('option', { text: type.name, attributes: { value: type.id } }));
    filter.value = typeId;
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (typeId) params.set('typeId', typeId);
    const thoughts = await api(`/api/thoughts?${params}`);
    for (const item of thoughts) {
      const row = element('li', { className: 'thought-card' });
      const title = element('h3');
      title.append(element('a', { text: thoughtLabel(item), attributes: { href: `#/thoughts/${item.id}` } }));
      const actions = element('div', { className: 'thought-card-actions' });
      const remove = element('button', { text: 'Delete', className: 'danger', attributes: { type: 'button', 'aria-label': `Delete ${thoughtLabel(item)}` } });
      actions.append(element('time', { text: `Updated ${new Date(item.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`, attributes: { datetime: item.updatedAt } }), remove);
      row.append(element('span', { text: item.typeName, className: 'thought-badge' }), title, element('p', { text: item.content, className: 'thought-excerpt' }), actions);
      remove.addEventListener('click', () => confirmDelete({
        message: 'Delete this thought? This cannot be undone.', confirmText: 'Delete thought',
        onConfirm: async () => { await api(`/api/thoughts/${item.id}`, { method: 'DELETE' }); await renderThoughtList({ query, typeId }); }
      }));
      list.append(row);
    }
    if (!thoughts.length) {
      const empty = element('li', { className: 'thought-empty' });
      empty.append(element('p', { text: query || typeId ? 'No thoughts match these filters.' : 'A little room for your next idea.' }), element('a', { text: 'New thought', className: 'button-link', attributes: { href: '#/thoughts/new' } }));
      list.append(empty);
    }
  } catch (error) {
    list.replaceChildren(element('li', { text: error.message }));
  }
  search.addEventListener('change', () => renderThoughtList({ query: search.value, typeId: filter.value }));
  filter.addEventListener('change', () => renderThoughtList({ query: search.value, typeId: filter.value }));
  newThought.addEventListener('click', () => { location.hash = '#/thoughts/new'; });
  heading.focus();
}

export async function renderThoughtEditor(id = 'new') {
  let editorSaver;
  const isNew = id === 'new';
  const heading = element('h2', { text: isNew ? 'New thought' : 'Edit thought', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Write it down before it slips away.', className: 'page-intro' });
  const editor = element('div', { className: 'thought-editor' });
  const typeLabel = element('label', { text: 'Thought type', attributes: { for: 'thought-type' } });
  const type = element('select', { attributes: { id: 'thought-type' } });
  const titleLabel = element('label', { text: 'Title (optional)', attributes: { for: 'thought-title' } });
  const title = element('input', { attributes: { id: 'thought-title', maxlength: '200' } });
  const contentLabel = element('label', { text: 'Thought', attributes: { for: 'thought-content' } });
  const content = element('textarea', { attributes: { id: 'thought-content', rows: '16' } });
  const retry = element('button', { text: 'Retry save', attributes: { type: 'button', hidden: '' } });
  const remove = element('button', { text: 'Delete thought', className: 'danger', attributes: { type: 'button', hidden: '' } });
  const actions = element('div', { className: 'editor-footer' });
  actions.append(retry, remove);
  editor.append(typeLabel, type, titleLabel, title, contentLabel, content, actions);
  app.replaceChildren(heading, intro, editor);
  try {
    const [types, saved] = await Promise.all([api('/api/thought-types'), isNew ? Promise.resolve(null) : api(`/api/thoughts/${id}`)]);
    if (!content.isConnected) return;
    type.append(element('option', { text: 'Uncategorized', attributes: { value: '' } }));
    for (const item of types) type.append(element('option', { text: item.name, attributes: { value: item.id } }));
    const saveThought = createThoughtSaver({
      id: isNew ? null : id,
      onCreated: (thoughtId) => location.replace(`#/thoughts/${thoughtId}`)
    });
    editorSaver = autosaver = createAutosaver({
      draftKey: `thought:${id}`,
      save: saveThought,
      onStatus: (value) => { setStatus(value); retry.hidden = value !== 'Save failed'; }
    });
    const draft = thoughtDraft(editorSaver.restore());
    const value = draft ?? saved ?? { typeId: null, title: '', content: '' };
    type.value = value.typeId ?? '';
    title.value = value.title ?? '';
    content.value = value.content;
    if (draft) { setStatus('Save failed'); retry.hidden = false; }
    remove.hidden = isNew;
  } catch (error) {
    setStatus('Save failed');
    app.replaceChildren(element('p', { text: error.message }));
    return;
  }
  const save = () => editorSaver.input(JSON.stringify({ typeId: type.value ? Number(type.value) : null, title: title.value || null, content: content.value }));
  type.addEventListener('change', save);
  title.addEventListener('input', save);
  content.addEventListener('input', save);
  retry.addEventListener('click', () => editorSaver.flush());
  remove.addEventListener('click', () => confirmDelete({
    message: 'Delete this thought? This cannot be undone.', confirmText: 'Delete thought',
    onConfirm: async () => { await api(`/api/thoughts/${id}`, { method: 'DELETE' }); location.hash = '#/thoughts'; }
  }));
  heading.focus();
}

export async function renderSettings() {
  const heading = element('h2', { text: 'Settings', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Set up your writing space and keep it safely backed up.', className: 'page-intro' });
  const backupSection = element('section', { className: 'settings-card' });
  const backupHeading = element('h3', { text: 'Backup and restore' });
  const download = element('a', { text: 'Export backup', className: 'button-link', attributes: { href: '/api/backup' } });
  const restoreLabel = element('label', { text: 'Restore backup file', attributes: { for: 'restore-backup' } });
  const restoreFile = element('input', { attributes: { id: 'restore-backup', type: 'file', accept: '.json,application/json' } });
  const preview = element('p', { text: 'Choose a backup to preview its record counts.', attributes: { 'aria-live': 'polite' } });
  const restore = element('button', { text: 'Restore backup', className: 'danger', attributes: { type: 'submit', disabled: '' } });
  const restoreForm = element('form', { className: 'backup-controls' });
  restoreForm.append(restoreLabel, restoreFile, preview, restore);
  const label = element('label', { text: 'New thought type', attributes: { for: 'new-thought-type' } });
  const name = element('input', { attributes: { id: 'new-thought-type', maxlength: '50' } });
  const form = element('form', { className: 'type-form' });
  const list = element('ul', { className: 'type-list' });
  const typesSection = element('section', { className: 'settings-card' });
  const appearanceSection = element('section', { className: 'settings-card' });
  const lifeSection = element('section', { className: 'settings-card' });
  const birthDateLabel = element('label', { text: 'Birth date', attributes: { for: 'birth-date' } });
  const birthDate = element('input', { attributes: { id: 'birth-date', type: 'date', max: localDateString(), required: '' } });
  const birthDateForm = element('form', { className: 'type-form' });
  const modeOptions = element('div', { className: 'settings-options' });
  const accentOptions = element('div', { className: 'accent-options' });
  const modeFieldset = element('fieldset', { className: 'settings-control-group' });
  const accentFieldset = element('fieldset', { className: 'settings-control-group' });
  const controls = { appearanceMode: new Map(), accentColor: new Map() };
  let settings = { appearanceMode: 'system', accentColor: 'green', birthDate: null };
  let confirmedSettings = settings;
  let settingsSave = Promise.resolve();
  const syncSettings = (next) => {
    for (const [value, input] of controls.appearanceMode) input.checked = value === next.appearanceMode;
    for (const [value, input] of controls.accentColor) input.checked = value === next.accentColor;
    birthDate.value = next.birthDate ?? '';
  };
  const saveSetting = (key, value) => {
    const next = { ...settings, [key]: value };
    settings = next;
    applySettings(next);
    syncSettings(next);
    settingsSave = settingsSave.then(async () => {
      try {
        const saved = await api('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) });
        confirmedSettings = saved;
        if (settings !== next) return;
        settings = saved;
        applySettings(saved);
        syncSettings(saved);
      } catch (error) {
        if (settings !== next) return;
        settings = confirmedSettings;
        applySettings(confirmedSettings);
        syncSettings(confirmedSettings);
        setStatus(error.message, 'error');
      }
    });
    return settingsSave;
  };
  const radio = (key, name, value, text, className = 'settings-option') => {
    const input = element('input', { attributes: { type: 'radio', name, value } });
    const label = element('label', { className, attributes: className === 'accent-swatch' ? { 'data-accent-swatch': value } : {} });
    input.addEventListener('change', () => saveSetting(key, value));
    label.append(input, element('span', { text }));
    controls[key].set(value, input);
    return label;
  };
  label.append(name);
  form.append(label, element('button', { text: 'Add type', className: 'primary', attributes: { type: 'submit' } }));
  backupSection.append(backupHeading, download, restoreForm);
  typesSection.append(element('h3', { text: 'Thought types' }), form, element('p', { text: 'Deleting a type does not delete writing; it becomes Uncategorized.' }), list);
  modeFieldset.append(element('legend', { text: 'Appearance' }));
  for (const [value, text] of [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]) modeOptions.append(radio('appearanceMode', 'appearance-mode', value, text));
  accentFieldset.append(element('legend', { text: 'Accent color' }));
  for (const [value, text] of [['green', 'Green'], ['blue', 'Blue'], ['plum', 'Plum'], ['terracotta', 'Terracotta'], ['gold', 'Gold']]) accentOptions.append(radio('accentColor', 'accent-color', value, text, 'accent-swatch'));
  modeFieldset.append(modeOptions);
  accentFieldset.append(accentOptions);
  appearanceSection.append(element('h3', { text: 'Appearance' }), element('p', { text: 'Choose the look that feels easiest to write in.' }), modeFieldset, accentFieldset);
  birthDateLabel.append(birthDate);
  birthDateForm.append(birthDateLabel, element('button', { text: 'Save birth date', className: 'primary', attributes: { type: 'submit' } }));
  lifeSection.append(element('h3', { text: 'Life in weeks' }), element('p', { text: 'Your dashboard fills one dot for every seven days since you were born.' }), birthDateForm);
  app.replaceChildren(heading, intro, appearanceSection, lifeSection, backupSection, typesSection);
  try {
    settings = await api('/api/settings');
    confirmedSettings = settings;
    applySettings(settings);
    syncSettings(settings);
  } catch (error) { setStatus(error.message, 'error'); }
  birthDateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSetting('birthDate', birthDate.value);
  });
  let selectedBackup;
  restoreFile.addEventListener('change', async () => {
    selectedBackup = undefined;
    restore.disabled = true;
    const file = restoreFile.files?.[0];
    if (!file) return preview.textContent = 'Choose a backup to preview its record counts.';
    try {
      const backup = JSON.parse(await file.text());
      const counts = backupPreview(backup);
      selectedBackup = backup;
      restore.disabled = false;
      preview.textContent = `${counts.dailyEntries} daily entries, ${counts.thoughtTypes} thought types, ${counts.thoughts} thoughts, ${counts.wishlistItems} wishlist items.`;
    } catch (error) { preview.textContent = error.message || 'Backup file is not valid JSON.'; }
  });
  restoreForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!selectedBackup) return;
    confirmDelete({
      message: 'Restore this backup? Current data will be replaced.', confirmText: 'Restore backup',
      onConfirm: async () => {
        try {
          const counts = await api('/api/restore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(selectedBackup) });
          setStatus(`Restored ${counts.dailyEntries} daily entries, ${counts.thoughtTypes} thought types, ${counts.thoughts} thoughts, ${counts.wishlistItems} wishlist items.`);
          renderRoute();
        } catch (error) { setStatus(error.message, 'error'); }
      }
    });
  });
  try {
    const types = await api('/api/thought-types');
    for (const type of types) {
      const input = element('input', { attributes: { value: type.name, maxlength: '50', 'aria-label': `Thought type ${type.name}` } });
      const rename = element('button', { text: 'Rename', attributes: { type: 'button' } });
      const remove = element('button', { text: 'Delete', className: 'danger', attributes: { type: 'button' } });
      const row = element('li');
      row.append(input, rename, remove);
      rename.addEventListener('click', async () => {
        try {
          await api(`/api/thought-types/${type.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: input.value }) });
          setStatus('Thought type renamed.');
          await renderSettings();
        } catch (error) {
          setStatus(error.message, 'error');
          input.focus();
        }
      });
      remove.addEventListener('click', () => confirmDelete({
        message: `Delete ${type.name}? Its writing will become Uncategorized.`, confirmText: 'Delete type',
        onConfirm: async () => { await api(`/api/thought-types/${type.id}`, { method: 'DELETE' }); renderSettings(); }
      }));
      list.append(row);
    }
  } catch (error) { setStatus(error.message, 'error'); }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try { await api('/api/thought-types', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name.value }) }); renderSettings(); }
    catch (error) { setStatus(error.message, 'error'); }
  });
  heading.focus();
}

export function renderAccount() {
  const user = authentication?.clerk.user;
  const email = user?.primaryEmailAddress?.emailAddress ?? 'No email address available';
  const name = user?.fullName || user?.firstName || email;
  const connectedAccounts = user?.externalAccounts?.map(({ provider }) => provider?.replace(/^oauth_/, '')).filter(Boolean) ?? [];
  const heading = element('h2', { text: 'Account', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Your Daybook identity and account security.', className: 'page-intro' });
  const profile = element('section', { className: 'settings-card account-card' });
  const security = element('section', { className: 'settings-card account-card' });
  const avatar = user?.imageUrl
    ? element('img', { className: 'account-avatar', attributes: { src: user.imageUrl, alt: '' } })
    : element('span', { className: 'account-avatar account-avatar-fallback', text: name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase(), attributes: { 'aria-hidden': 'true' } });
  const profileDetails = element('div', { className: 'account-profile-details' });
  const accountDetails = element('dl', { className: 'account-details' });
  const emailDetail = element('div');
  const connectedDetail = element('div');
  emailDetail.append(element('dt', { text: 'Email' }), element('dd', { text: email }));
  connectedDetail.append(element('dt', { text: 'Connected account' }), element('dd', { text: connectedAccounts.length ? connectedAccounts.join(', ') : 'None' }));
  accountDetails.append(emailDetail, connectedDetail);
  profileDetails.append(element('strong', { text: name }), accountDetails);
  profile.append(element('h3', { text: 'Profile' }), element('div', { className: 'account-profile' }));
  profile.lastElementChild.append(avatar, profileDetails);
  security.append(
    element('h3', { text: 'Security' }),
    element('p', { text: 'Authentication is securely managed by Clerk.' })
  );
  const grid = element('div', { className: 'account-grid' });
  grid.append(profile, security);
  app.replaceChildren(heading, intro, grid);
  heading.focus();
}

function syncNavigation() {
  const route = location.hash.split('?')[0].split('/')[1] || 'dashboard';
  for (const link of primaryNav.querySelectorAll('[data-route]')) {
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  setNavigationOpen(false);
}

function setNavigationOpen(open) {
  primaryNav.toggleAttribute('data-open', open);
  document.querySelector('#app-sidebar').toggleAttribute('data-open', open);
  document.querySelector('#nav-backdrop').hidden = !open;
  navToggle.setAttribute('aria-expanded', String(open));
}

function renderRoute() {
  syncNavigation();
  const thought = /^#\/thoughts\/(\d+)$/.exec(location.hash);
  if (location.hash === '#/memories') return renderMemories();
  if (location.hash === '#/thoughts') return renderThoughtList();
  if (location.hash === '#/thoughts/new') return renderThoughtEditor();
  if (thought) return renderThoughtEditor(thought[1]);
  if (location.hash.split('?')[0] === '#/wishlist') return renderWishlist();
  if (location.hash === '#/settings') return renderSettings();
  if (location.hash === '#/account') return renderAccount();
  const journal = /^#\/journal\/(\d{4}-\d{2}-\d{2})$/.exec(location.hash);
  if (location.hash === '#/journal' || journal) return renderJournal(journal?.[1] ?? localDateString());
  return renderDashboard();
}

async function startApp() {
  const clerk = await loadClerk(globalThis.daybookAuthConfig);
  if (!await initializeAuthentication(globalThis.daybookAuthConfig, clerk)) return;
  const returnHash = sessionStorage.getItem('daybook:return-hash');
  if (returnHash) {
    sessionStorage.removeItem('daybook:return-hash');
    location.hash = returnHash;
  }
  const sidebar = document.querySelector('#app-sidebar');
  navToggle.addEventListener('click', () => {
    const open = navToggle.getAttribute('aria-expanded') !== 'true';
    setNavigationOpen(open);
    if (open) primaryNav.querySelector('a').focus();
  });
  document.querySelector('#nav-backdrop').addEventListener('click', () => {
    setNavigationOpen(false);
    navToggle.focus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !primaryNav.hasAttribute('data-open')) return;
    setNavigationOpen(false);
    navToggle.focus();
  });
  window.addEventListener('beforeunload', (event) => {
    if (!autosaver?.hasPending()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  const currentDate = document.querySelector('#current-date');
  currentDate.dateTime = localDateString();
  currentDate.textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  setupGlobalSearch();
  api('/api/settings').catch(() => {
    setStatus('Unable to load appearance. Using system defaults.', 'error');
    return { appearanceMode: 'system', accentColor: 'green' };
  }).then((settings) => {
    applySettings(settings);
    setupThemeToggle();
    window.addEventListener('hashchange', renderRoute);
    renderRoute();
  });
  sidebar.addEventListener('click', (event) => {
    if (!event.target.closest('a') || !primaryNav.hasAttribute('data-open')) return;
    setNavigationOpen(false);
    navToggle.focus();
  });
  sidebar.addEventListener('focusout', (event) => {
    if (event.relatedTarget && event.relatedTarget.id !== 'nav-backdrop' && !sidebar.contains(event.relatedTarget)) setNavigationOpen(false);
  });
  window.matchMedia('(max-width: 760px)').addEventListener('change', () => setNavigationOpen(false));
}

if (typeof window !== 'undefined' && globalThis.daybookAuthConfig) {
  startApp().catch((error) => setStatus(error.message, 'error'));
}

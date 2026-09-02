const app = globalThis.document?.querySelector('#app');
const status = globalThis.document?.querySelector('#status');
let autosaver;

export function localDateString(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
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

function setStatus(value) {
  status.textContent = value;
  status.dataset.state = value.toLowerCase().replaceAll(' ', '-');
}

export async function api(path, options = {}) {
  const response = await fetch(path, options);
  const body = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message ?? 'Request failed.');
  return body;
}

export function backupPreview(backup) {
  const keys = ['dailyEntries', 'thoughtTypes', 'thoughts', 'wishlistItems'];
  if (!backup || typeof backup !== 'object' || keys.some((key) => !Array.isArray(backup[key]))) throw new Error('Backup file must include all four data arrays.');
  return Object.fromEntries(keys.map((key) => [key, backup[key].length]));
}

export function createAutosaver({ draftKey, save, onStatus, delay = 700 }) {
  let value = sessionStorage.getItem(draftKey) ?? '';
  let timer;
  let inFlight = false;
  let needsSave = false;
  let dirty = sessionStorage.getItem(draftKey) !== null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(flush, delay); };
  async function flush() {
    clearTimeout(timer);
    if (!dirty || inFlight) { if (inFlight && dirty) needsSave = true; return; }
    const savingValue = value;
    inFlight = true;
    needsSave = false;
    onStatus('Saving');
    try {
      await save(savingValue);
      if (value === savingValue && sessionStorage.getItem(draftKey) === savingValue) {
        sessionStorage.removeItem(draftKey);
        dirty = false;
        onStatus('Saved locally');
      }
    } catch {
      dirty = true;
      onStatus('Save failed');
    } finally {
      inFlight = false;
      if (needsSave || (dirty && value !== savingValue)) flush();
    }
  }
  return {
    input(nextValue) { value = nextValue; dirty = true; sessionStorage.setItem(draftKey, value); onStatus('Saving'); if (inFlight) needsSave = true; else schedule(); },
    flush,
    restore() { return sessionStorage.getItem(draftKey); },
    hasPending() { return dirty || inFlight; }
  };
}

function thoughtLabel(thought) {
  return thought.title || thought.content.split(/\r?\n/).find((line) => line.trim())?.trim() || 'Untitled thought';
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
  const dialog = element('dialog');
  const form = element('form', { attributes: { method: 'dialog' } });
  form.append(element('p', { text: message }), element('button', { text: 'Cancel', attributes: { value: 'cancel' } }), element('button', { text: confirmText, className: 'danger', attributes: { value: 'confirm' } }));
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', async () => {
    dialog.remove();
    if (dialog.returnValue === 'confirm') await onConfirm();
  });
  dialog.showModal();
}

function wishlistPresetEndDate(timeframe, startsOn) {
  if (timeframe === 'day') return startsOn;
  const date = new Date(`${startsOn}T00:00:00Z`);
  if (timeframe === 'week') date.setUTCDate(date.getUTCDate() + 6);
  if (timeframe === 'year') {
    date.setUTCFullYear(date.getUTCFullYear() + 1);
    date.setUTCDate(date.getUTCDate() - 1);
  }
  return date.toISOString().slice(0, 10);
}

export function openWishlistDialog(item = null, timeframe = 'day') {
  const dialog = element('dialog');
  const form = element('form');
  const heading = element('h2', { text: item ? 'Edit wishlist item' : 'New wishlist item' });
  const error = element('p', { className: 'dialog-error', attributes: { role: 'alert' } });
  const titleLabel = element('label', { text: 'Title', attributes: { for: 'wishlist-title' } });
  const title = element('input', { attributes: { id: 'wishlist-title', maxlength: '200', required: '' } });
  const notesLabel = element('label', { text: 'Notes (optional)', attributes: { for: 'wishlist-notes' } });
  const notes = element('textarea', { attributes: { id: 'wishlist-notes', rows: '4' } });
  const timeframeLabel = element('label', { text: 'Timeframe', attributes: { for: 'wishlist-timeframe' } });
  const timeframeInput = element('select', { attributes: { id: 'wishlist-timeframe' } });
  const startsLabel = element('label', { text: 'Starts on', attributes: { for: 'wishlist-starts-on' } });
  const startsOn = element('input', { attributes: { id: 'wishlist-starts-on', type: 'date', required: '' } });
  const endsRow = element('div');
  const endsLabel = element('label', { text: 'Ends on', attributes: { for: 'wishlist-ends-on' } });
  const endsOn = element('input', { attributes: { id: 'wishlist-ends-on', type: 'date', required: '' } });
  const range = element('p', { className: 'wishlist-range', attributes: { 'aria-live': 'polite' } });
  const cancel = element('button', { text: 'Cancel', attributes: { type: 'button' } });
  const save = element('button', { text: item ? 'Save changes' : 'Add item', attributes: { type: 'submit' } });
  const remove = element('button', { text: 'Delete item', className: 'danger', attributes: { type: 'button', hidden: '' } });
  for (const value of ['day', 'week', 'year', 'custom']) timeframeInput.append(element('option', { text: value[0].toUpperCase() + value.slice(1), attributes: { value } }));
  endsRow.append(endsLabel, endsOn);
  form.append(heading, error, titleLabel, title, notesLabel, notes, timeframeLabel, timeframeInput, startsLabel, startsOn, endsRow, range, cancel, save, remove);
  dialog.append(form);
  document.body.append(dialog);
  title.value = item?.title ?? '';
  notes.value = item?.notes ?? '';
  timeframeInput.value = item?.timeframe ?? timeframe;
  startsOn.value = item?.startsOn ?? localDateString();
  endsOn.value = item?.endsOn ?? startsOn.value;
  const updateRange = () => {
    const preset = timeframeInput.value !== 'custom';
    const calculatedEnd = startsOn.value && preset ? wishlistPresetEndDate(timeframeInput.value, startsOn.value) : endsOn.value;
    if (preset && calculatedEnd) endsOn.value = calculatedEnd;
    endsRow.hidden = preset;
    endsOn.disabled = preset;
    endsOn.min = startsOn.value;
    range.textContent = startsOn.value && calculatedEnd ? `Range: ${startsOn.value} to ${calculatedEnd}` : 'Choose a start date.';
  };
  updateRange();
  timeframeInput.addEventListener('change', updateRange);
  startsOn.addEventListener('change', updateRange);
  endsOn.addEventListener('change', updateRange);
  cancel.addEventListener('click', () => dialog.close());
  remove.hidden = !item;
  remove.addEventListener('click', () => {
    dialog.close();
    confirmDelete({
      message: `Delete ${item.title}? This cannot be undone.`, confirmText: 'Delete item',
      onConfirm: async () => {
        try { await api(`/api/wishlist/${item.id}`, { method: 'DELETE' }); await renderWishlist(timeframe); }
        catch (requestError) { setStatus(requestError.message); }
      }
    });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    const payload = { title: title.value, notes: notes.value, timeframe: timeframeInput.value, startsOn: startsOn.value, endsOn: timeframeInput.value === 'custom' ? endsOn.value : null, completedAt: item?.completedAt ?? null };
    try {
      await api(item ? `/api/wishlist/${item.id}` : '/api/wishlist', { method: item ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      dialog.close();
      await renderWishlist(timeframe);
    } catch (requestError) {
      error.textContent = requestError.message;
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
  title.focus();
}

export async function renderWishlist(timeframe = 'day') {
  const heading = element('h2', { text: 'Wishlist', attributes: { tabindex: '-1' } });
  const tabs = element('div', { className: 'wishlist-tabs', attributes: { role: 'group', 'aria-label': 'Wishlist timeframe' } });
  const add = element('button', { text: 'Add item', attributes: { type: 'button' } });
  const list = element('div', { className: 'wishlist-list' });
  for (const value of ['day', 'week', 'year', 'custom']) {
    const tab = element('button', { text: value[0].toUpperCase() + value.slice(1), attributes: { type: 'button', 'aria-pressed': String(value === timeframe) } });
    if (value === timeframe) tab.className = 'selected';
    tab.addEventListener('click', () => renderWishlist(value));
    tabs.append(tab);
  }
  app.replaceChildren(heading, tabs, add, list);
  add.addEventListener('click', () => openWishlistDialog(null, timeframe));
  try {
    const items = await api(`/api/wishlist?${new URLSearchParams({ timeframe })}`);
    for (const state of ['active', 'upcoming', 'overdue', 'complete']) {
      const groupItems = items.filter((item) => item.state === state);
      if (!groupItems.length) continue;
      const group = element('section', { className: `wishlist-group wishlist-${state}` });
      const groupHeading = element('h3', { text: state[0].toUpperCase() + state.slice(1) });
      const groupList = element('ul');
      for (const item of groupItems) {
        const checkbox = element('input', { attributes: { type: 'checkbox', 'aria-label': `Mark ${item.title} complete` } });
        checkbox.checked = Boolean(item.completedAt);
        const edit = element('button', { text: 'Edit', attributes: { type: 'button' } });
        const row = element('li');
        row.append(checkbox, element('strong', { text: item.title }), element('span', { text: `${state} · ${item.startsOn} to ${item.endsOn}`, className: 'wishlist-meta' }), edit);
        checkbox.addEventListener('change', async () => {
          checkbox.disabled = true;
          try {
            await api(`/api/wishlist/${item.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: item.title, notes: item.notes, timeframe: item.timeframe, startsOn: item.startsOn, endsOn: item.timeframe === 'custom' ? item.endsOn : null, completedAt: checkbox.checked ? new Date().toISOString() : null }) });
            await renderWishlist(timeframe);
          } catch (requestError) {
            checkbox.checked = !checkbox.checked;
            checkbox.disabled = false;
            setStatus(requestError.message);
          }
        });
        edit.addEventListener('click', () => openWishlistDialog(item, timeframe));
        groupList.append(row);
      }
      group.append(groupHeading, groupList);
      list.append(group);
    }
    if (!items.length) list.append(element('p', { text: 'No items in this timeframe yet.' }));
  } catch (error) {
    list.replaceChildren(element('p', { text: error.message }));
  }
  heading.focus();
}

export async function renderJournal(date) {
  const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : localDateString();
  const heading = element('h2', { text: selectedDate });
  const controls = element('div', { className: 'journal-controls' });
  const previous = element('button', { text: 'Previous day', attributes: { type: 'button' } });
  const next = element('button', { text: 'Next day', attributes: { type: 'button' } });
  const calendar = element('button', { text: 'Calendar', attributes: { type: 'button' } });
  const monthLabel = element('label', { text: 'Calendar month' });
  const month = element('input', { attributes: { type: 'month', value: selectedDate.slice(0, 7), 'aria-label': 'Calendar month' } });
  const markedDays = element('p', { className: 'calendar-days' });
  const streak = element('p', { className: 'streak' });
  const label = element('label', { text: 'Journal entry', attributes: { for: 'journal-content' } });
  const textarea = element('textarea', { attributes: { id: 'journal-content', rows: '16' } });
  const words = element('p', { className: 'word-count' });
  const retry = element('button', { text: 'Retry save', attributes: { type: 'button', hidden: '' } });
  controls.append(previous, next, calendar, monthLabel, month);
  app.replaceChildren(heading, controls, streak, markedDays, label, textarea, words, retry);
  const updateWords = () => { const count = textarea.value.trim() ? textarea.value.trim().split(/\s+/).length : 0; words.textContent = `${count} words`; };
  const refreshMonth = async () => {
    try { const dates = await api(`/api/journal/month/${month.value}`); markedDays.textContent = dates.length ? `Entries: ${dates.join(', ')}` : 'No entries this month.'; }
    catch { markedDays.textContent = 'Unable to load calendar.'; }
  };
  try {
    const [entry, currentStreak] = await Promise.all([api(`/api/journal/${selectedDate}`), api('/api/journal/streak')]);
    if (!textarea.isConnected) return;
    autosaver = createAutosaver({
      draftKey: `daybook:journal:${selectedDate}`,
      save: (content) => api(`/api/journal/${selectedDate}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content }) }),
      onStatus: (value) => { setStatus(value); retry.hidden = value !== 'Save failed'; }
    });
    const draft = autosaver.restore();
    textarea.value = draft ?? entry.content;
    if (draft !== null) { setStatus('Save failed'); retry.hidden = false; }
    streak.textContent = currentStreak.count ? `${currentStreak.count}-day writing streak` : 'Start a writing streak today.';
    updateWords();
    await refreshMonth();
  } catch (error) {
    setStatus('Save failed');
    app.replaceChildren(element('p', { text: error.message }));
    return;
  }
  textarea.addEventListener('input', () => { updateWords(); autosaver.input(textarea.value); });
  retry.addEventListener('click', () => autosaver.flush());
  previous.addEventListener('click', () => { location.hash = `#/journal/${shiftDate(selectedDate, -1)}`; });
  next.addEventListener('click', () => { location.hash = `#/journal/${shiftDate(selectedDate, 1)}`; });
  calendar.addEventListener('click', () => (month.showPicker?.() ?? month.focus()));
  month.addEventListener('change', refreshMonth);
}

export async function renderThoughtList({ query = '', typeId = '' } = {}) {
  const heading = element('h2', { text: 'Thoughts', attributes: { tabindex: '-1' } });
  const searchLabel = element('label', { text: 'Search thoughts', attributes: { for: 'thought-search' } });
  const search = element('input', { attributes: { id: 'thought-search', type: 'search', value: query } });
  const typeLabel = element('label', { text: 'Thought type', attributes: { for: 'thought-type-filter' } });
  const filter = element('select', { attributes: { id: 'thought-type-filter' } });
  const newThought = element('button', { text: 'New thought', attributes: { type: 'button' } });
  const list = element('ul', { className: 'thought-list' });
  app.replaceChildren(heading, searchLabel, search, typeLabel, filter, newThought, list);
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
      const row = element('li');
      row.append(element('a', { text: thoughtLabel(item), attributes: { href: `#/thoughts/${item.id}` } }), element('span', { text: `${item.typeName} · Updated ${new Date(item.updatedAt).toLocaleString()}` }));
      list.append(row);
    }
    if (!thoughts.length) list.append(element('li', { text: 'No thoughts yet.' }));
  } catch (error) {
    list.replaceChildren(element('li', { text: error.message }));
  }
  search.addEventListener('change', () => renderThoughtList({ query: search.value, typeId: filter.value }));
  filter.addEventListener('change', () => renderThoughtList({ query: search.value, typeId: filter.value }));
  newThought.addEventListener('click', () => { location.hash = '#/thoughts/new'; });
  heading.focus();
}

export async function renderThoughtEditor(id = 'new') {
  const isNew = id === 'new';
  const heading = element('h2', { text: isNew ? 'New thought' : 'Edit thought' });
  const typeLabel = element('label', { text: 'Thought type', attributes: { for: 'thought-type' } });
  const type = element('select', { attributes: { id: 'thought-type' } });
  const titleLabel = element('label', { text: 'Title (optional)', attributes: { for: 'thought-title' } });
  const title = element('input', { attributes: { id: 'thought-title', maxlength: '200' } });
  const contentLabel = element('label', { text: 'Thought', attributes: { for: 'thought-content' } });
  const content = element('textarea', { attributes: { id: 'thought-content', rows: '16' } });
  const retry = element('button', { text: 'Retry save', attributes: { type: 'button', hidden: '' } });
  const remove = element('button', { text: 'Delete thought', className: 'danger', attributes: { type: 'button', hidden: '' } });
  app.replaceChildren(heading, typeLabel, type, titleLabel, title, contentLabel, content, retry, remove);
  try {
    const [types, saved] = await Promise.all([api('/api/thought-types'), isNew ? Promise.resolve(null) : api(`/api/thoughts/${id}`)]);
    if (!content.isConnected) return;
    type.append(element('option', { text: 'Uncategorized', attributes: { value: '' } }));
    for (const item of types) type.append(element('option', { text: item.name, attributes: { value: item.id } }));
    const saveThought = createThoughtSaver({
      id: isNew ? null : id,
      onCreated: (thoughtId) => location.replace(`#/thoughts/${thoughtId}`)
    });
    autosaver = createAutosaver({
      draftKey: `daybook:thought:${id}`,
      save: saveThought,
      onStatus: (value) => { setStatus(value); retry.hidden = value !== 'Save failed'; }
    });
    const draft = thoughtDraft(autosaver.restore());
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
  const save = () => autosaver.input(JSON.stringify({ typeId: type.value ? Number(type.value) : null, title: title.value || null, content: content.value }));
  type.addEventListener('change', save);
  title.addEventListener('input', save);
  content.addEventListener('input', save);
  retry.addEventListener('click', () => autosaver.flush());
  remove.addEventListener('click', () => confirmDelete({
    message: 'Delete this thought? This cannot be undone.', confirmText: 'Delete thought',
    onConfirm: async () => { await api(`/api/thoughts/${id}`, { method: 'DELETE' }); location.hash = '#/thoughts'; }
  }));
}

export async function renderSettings() {
  const heading = element('h2', { text: 'Settings' });
  const backupHeading = element('h3', { text: 'Backup and restore' });
  const download = element('a', { text: 'Export backup', attributes: { href: '/api/backup' } });
  const restoreLabel = element('label', { text: 'Restore backup file', attributes: { for: 'restore-backup' } });
  const restoreFile = element('input', { attributes: { id: 'restore-backup', type: 'file', accept: '.json,application/json' } });
  const preview = element('p', { text: 'Choose a backup to preview its record counts.', attributes: { 'aria-live': 'polite' } });
  const restore = element('button', { text: 'Restore backup', className: 'danger', attributes: { type: 'submit', disabled: '' } });
  const restoreForm = element('form', { className: 'backup-controls' });
  restoreForm.append(restoreLabel, restoreFile, preview, restore);
  const label = element('label', { text: 'New thought type', attributes: { for: 'new-thought-type' } });
  const name = element('input', { attributes: { id: 'new-thought-type', maxlength: '50' } });
  const form = element('form');
  const list = element('ul', { className: 'type-list' });
  form.append(label, name, element('button', { text: 'Add type', attributes: { type: 'submit' } }));
  app.replaceChildren(heading, backupHeading, download, restoreForm, element('h3', { text: 'Thought types' }), form, element('p', { text: 'Deleting a type does not delete writing; it becomes Uncategorized.' }), list);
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
        } catch (error) { setStatus(error.message); }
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
      rename.addEventListener('click', async () => { await api(`/api/thought-types/${type.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: input.value }) }); renderSettings(); });
      remove.addEventListener('click', () => confirmDelete({
        message: `Delete ${type.name}? Its writing will become Uncategorized.`, confirmText: 'Delete type',
        onConfirm: async () => { await api(`/api/thought-types/${type.id}`, { method: 'DELETE' }); renderSettings(); }
      }));
      list.append(row);
    }
  } catch (error) { setStatus(error.message); }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try { await api('/api/thought-types', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name.value }) }); renderSettings(); }
    catch (error) { setStatus(error.message); }
  });
}

function renderRoute() {
  const thought = /^#\/thoughts\/(\d+)$/.exec(location.hash);
  if (location.hash === '#/thoughts') return renderThoughtList();
  if (location.hash === '#/thoughts/new') return renderThoughtEditor();
  if (thought) return renderThoughtEditor(thought[1]);
  if (location.hash === '#/wishlist') return renderWishlist();
  if (location.hash === '#/settings') return renderSettings();
  const journal = /^#\/journal\/(\d{4}-\d{2}-\d{2})$/.exec(location.hash);
  return renderJournal(journal?.[1] ?? localDateString());
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', renderRoute);
  window.addEventListener('beforeunload', (event) => {
    if (!autosaver?.hasPending()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  renderRoute();
}

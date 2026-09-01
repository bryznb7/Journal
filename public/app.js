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
  const label = element('label', { text: 'New thought type', attributes: { for: 'new-thought-type' } });
  const name = element('input', { attributes: { id: 'new-thought-type', maxlength: '50' } });
  const form = element('form');
  const list = element('ul', { className: 'type-list' });
  form.append(label, name, element('button', { text: 'Add type', attributes: { type: 'submit' } }));
  app.replaceChildren(heading, form, element('p', { text: 'Deleting a type does not delete writing; it becomes Uncategorized.' }), list);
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

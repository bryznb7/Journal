const app = globalThis.document?.querySelector('#app');
const status = globalThis.document?.querySelector('#status');
const primaryNav = globalThis.document?.querySelector('#primary-nav');
const navToggle = globalThis.document?.querySelector('#nav-toggle');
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

function setStatus(value, state) {
  status.textContent = value;
  status.dataset.state = state ?? value.toLowerCase().replaceAll(' ', '-');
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
  const timeframeLabel = element('label', { text: 'Timeframe', attributes: { for: 'wishlist-timeframe' } });
  const timeframeInput = element('select', { attributes: { id: 'wishlist-timeframe' } });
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
  for (const value of ['day', 'week', 'year', 'custom']) timeframeInput.append(element('option', { text: value[0].toUpperCase() + value.slice(1), attributes: { value } }));
  endsRow.append(endsLabel, endsOn);
  actions.append(cancel, save, remove);
  form.append(heading, description, error, titleLabel, title, notesLabel, notes, timeframeLabel, timeframeInput, startsLabel, startsOn, endsRow, range, actions);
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
        catch (requestError) { setStatus(requestError.message, 'error'); }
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
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (returnFocus?.isConnected) returnFocus.focus();
  });
  dialog.showModal();
  title.focus();
}

export async function renderWishlist(timeframe = 'day') {
  const heading = element('h2', { text: 'Wishlist', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Keep the things you hope to do close, without turning them into obligations.', className: 'page-intro' });
  const tabs = element('div', { className: 'wishlist-tabs', attributes: { role: 'group', 'aria-label': 'Wishlist timeframe' } });
  const add = element('button', { text: 'Add item', className: 'primary', attributes: { type: 'button' } });
  const list = element('div', { className: 'wishlist-list' });
  for (const value of ['day', 'week', 'year', 'custom']) {
    const tab = element('button', { text: value[0].toUpperCase() + value.slice(1), attributes: { type: 'button', 'aria-pressed': String(value === timeframe) } });
    if (value === timeframe) tab.className = 'selected';
    tab.addEventListener('click', () => renderWishlist(value));
    tabs.append(tab);
  }
  app.replaceChildren(heading, intro, tabs, add, list);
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
        const checkbox = element('input', { attributes: { type: 'checkbox', 'aria-label': `Mark ${item.title} ${item.completedAt ? 'incomplete' : 'complete'}` } });
        const checkControl = element('label', { className: 'check-control' });
        checkControl.append(checkbox);
        checkbox.checked = Boolean(item.completedAt);
        const edit = element('button', { text: 'Edit', attributes: { type: 'button' } });
        const row = element('li');
        const details = element('div');
        details.append(element('strong', { text: item.title }), element('span', { text: `${state} · ${item.startsOn} to ${item.endsOn}`, className: 'wishlist-meta' }));
        row.append(checkControl, details, edit);
        checkbox.addEventListener('change', async () => {
          checkbox.disabled = true;
          try {
            await api(`/api/wishlist/${item.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: item.title, notes: item.notes, timeframe: item.timeframe, startsOn: item.startsOn, endsOn: item.timeframe === 'custom' ? item.endsOn : null, completedAt: checkbox.checked ? new Date().toISOString() : null }) });
            await renderWishlist(timeframe);
          } catch (requestError) {
            checkbox.checked = !checkbox.checked;
            checkbox.disabled = false;
            setStatus(requestError.message, 'error');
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
  const heading = element('h2', { text: 'Good morning, Bryan', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'A quiet place for whatever today holds.', className: 'page-intro' });
  const layout = element('div', { className: 'journal-layout' });
  const dateRail = element('aside', { className: 'date-rail', attributes: { 'aria-label': 'Journal date navigation' } });
  const dateHeading = element('h3', { text: selectedDate });
  const controls = element('div', { className: 'journal-controls' });
  const previous = element('button', { text: 'Previous day', attributes: { type: 'button' } });
  const next = element('button', { text: 'Next day', attributes: { type: 'button' } });
  const calendar = element('button', { text: 'Open calendar', className: 'calendar-button', attributes: { type: 'button' } });
  const monthLabel = element('label', { text: 'Calendar month', attributes: { for: 'journal-month' } });
  const month = element('input', { attributes: { id: 'journal-month', type: 'month', value: selectedDate.slice(0, 7) } });
  const weekdays = element('div', { className: 'calendar-weekdays', attributes: { 'aria-hidden': 'true' } });
  for (const day of ['S', 'M', 'T', 'W', 'T', 'F', 'S']) weekdays.append(element('span', { text: day }));
  const markedDays = element('div', { className: 'calendar-days', attributes: { role: 'group' } });
  const streak = element('p', { className: 'streak' });
  const writingSurface = element('section', { className: 'writing-surface', attributes: { 'aria-labelledby': 'journal-prompt' } });
  const label = element('label', { text: 'Begin with one honest sentence', attributes: { id: 'journal-prompt', for: 'journal-content' } });
  const supportingCopy = element('p', { text: 'No need to make it perfect. Just make it yours.', className: 'supporting-copy' });
  const textarea = element('textarea', { attributes: { id: 'journal-content', rows: '16' } });
  const words = element('p', { className: 'word-count' });
  const retry = element('button', { text: 'Retry save', attributes: { type: 'button', hidden: '' } });
  const editorFooter = element('div', { className: 'editor-footer' });
  controls.append(previous, next, calendar, monthLabel, month);
  dateRail.append(dateHeading, controls, streak, weekdays, markedDays);
  editorFooter.append(words, retry);
  writingSurface.append(label, supportingCopy, textarea, editorFooter);
  layout.append(dateRail, writingSurface);
  app.replaceChildren(heading, intro, layout);
  const updateWords = () => { const count = textarea.value.trim() ? textarea.value.trim().split(/\s+/).length : 0; words.textContent = `${count} words`; };
  const refreshMonth = async () => {
    try {
      const dates = new Set(await api(`/api/journal/month/${month.value}`));
      const days = calendarMonthDays(month.value);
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
      markedDays.setAttribute('aria-label', `Journal dates for ${month.value}`);
      markedDays.replaceChildren(...cells);
    }
    catch { markedDays.textContent = 'Unable to load calendar.'; }
  };
  const showStreak = (currentStreak) => {
    streak.textContent = currentStreak.count ? `${currentStreak.count}-day writing streak` : 'Start a writing streak today.';
  };
  const refreshStreak = async () => {
    try { showStreak(await api('/api/journal/streak')); }
    catch { streak.textContent = 'Unable to load writing streak.'; }
  };
  try {
    const [entry, currentStreak] = await Promise.all([api(`/api/journal/${selectedDate}`), api('/api/journal/streak')]);
    if (!textarea.isConnected) return;
    autosaver = createAutosaver({
      draftKey: `daybook:journal:${selectedDate}`,
      save: async (content) => {
        await api(`/api/journal/${selectedDate}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content }) });
        await Promise.all([refreshMonth(), refreshStreak()]);
      },
      onStatus: (value) => { setStatus(value); retry.hidden = value !== 'Save failed'; }
    });
    const draft = autosaver.restore();
    textarea.value = draft ?? entry.content;
    if (draft !== null) { setStatus('Save failed'); retry.hidden = false; }
    showStreak(currentStreak);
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
  heading.focus();
}

export async function renderSettings() {
  const heading = element('h2', { text: 'Settings', attributes: { tabindex: '-1' } });
  const intro = element('p', { text: 'Keep your categories useful and your writing safely backed up.', className: 'page-intro' });
  const backupSection = element('section', { className: 'settings-section' });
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
  const typesSection = element('section', { className: 'settings-section' });
  label.append(name);
  form.append(label, element('button', { text: 'Add type', className: 'primary', attributes: { type: 'submit' } }));
  backupSection.append(backupHeading, download, restoreForm);
  typesSection.append(element('h3', { text: 'Thought types' }), form, element('p', { text: 'Deleting a type does not delete writing; it becomes Uncategorized.' }), list);
  app.replaceChildren(heading, intro, backupSection, typesSection);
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

function syncNavigation() {
  const route = location.hash.split('/')[1] || 'journal';
  for (const link of primaryNav.querySelectorAll('[data-route]')) {
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  primaryNav.removeAttribute('data-open');
  navToggle.setAttribute('aria-expanded', 'false');
}

function renderRoute() {
  syncNavigation();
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
  navToggle.addEventListener('click', () => {
    const open = navToggle.getAttribute('aria-expanded') !== 'true';
    navToggle.setAttribute('aria-expanded', String(open));
    primaryNav.toggleAttribute('data-open', open);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !primaryNav.hasAttribute('data-open')) return;
    primaryNav.removeAttribute('data-open');
    navToggle.setAttribute('aria-expanded', 'false');
    navToggle.focus();
  });
  window.addEventListener('hashchange', renderRoute);
  window.addEventListener('beforeunload', (event) => {
    if (!autosaver?.hasPending()) return;
    event.preventDefault();
    event.returnValue = '';
  });
  renderRoute();
}

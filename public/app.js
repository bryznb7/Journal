const app = document.querySelector('#app');
const status = document.querySelector('#status');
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
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message ?? 'Request failed.');
  return body;
}

export function createAutosaver({ draftKey, save, onStatus, delay = 700 }) {
  let value = sessionStorage.getItem(draftKey) ?? '';
  let timer;
  let inFlight = false;
  let needsSave = false;
  let dirty = sessionStorage.getItem(draftKey) !== null;

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  };

  async function flush() {
    clearTimeout(timer);
    if (!dirty || inFlight) {
      if (inFlight && dirty) needsSave = true;
      return;
    }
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
    input(nextValue) {
      value = nextValue;
      dirty = true;
      sessionStorage.setItem(draftKey, value);
      onStatus('Saving');
      if (inFlight) needsSave = true;
      else schedule();
    },
    flush,
    restore() {
      return sessionStorage.getItem(draftKey);
    },
    hasPending() {
      return dirty || inFlight;
    }
  };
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

  const updateWords = () => {
    const count = textarea.value.trim() ? textarea.value.trim().split(/\s+/).length : 0;
    words.textContent = `${count} words`;
  };
  const refreshMonth = async () => {
    try {
      const dates = await api(`/api/journal/month/${month.value}`);
      markedDays.textContent = dates.length ? `Entries: ${dates.join(', ')}` : 'No entries this month.';
    } catch {
      markedDays.textContent = 'Unable to load calendar.';
    }
  };

  try {
    const [entry, currentStreak] = await Promise.all([
      api(`/api/journal/${selectedDate}`),
      api('/api/journal/streak')
    ]);
    if (!textarea.isConnected) return;
    autosaver = createAutosaver({
      draftKey: `daybook:journal:${selectedDate}`,
      save: (content) => api(`/api/journal/${selectedDate}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content })
      }),
      onStatus: (value) => {
        setStatus(value);
        retry.hidden = value !== 'Save failed';
      }
    });
    const draft = autosaver.restore();
    textarea.value = draft ?? entry.content;
    if (draft !== null) {
      setStatus('Save failed');
      retry.hidden = false;
    }
    streak.textContent = currentStreak.count ? `${currentStreak.count}-day writing streak` : 'Start a writing streak today.';
    updateWords();
    await refreshMonth();
  } catch (error) {
    setStatus('Save failed');
    app.replaceChildren(element('p', { text: error.message }));
    return;
  }

  textarea.addEventListener('input', () => {
    updateWords();
    autosaver.input(textarea.value);
  });
  retry.addEventListener('click', () => autosaver.flush());
  previous.addEventListener('click', () => { location.hash = `#/journal/${shiftDate(selectedDate, -1)}`; });
  next.addEventListener('click', () => { location.hash = `#/journal/${shiftDate(selectedDate, 1)}`; });
  calendar.addEventListener('click', () => (month.showPicker?.() ?? month.focus()));
  month.addEventListener('change', refreshMonth);
}

function renderRoute() {
  const match = /^#\/journal\/(\d{4}-\d{2}-\d{2})$/.exec(location.hash);
  renderJournal(match?.[1] ?? localDateString());
}

window.addEventListener('hashchange', renderRoute);
window.addEventListener('beforeunload', (event) => {
  if (!autosaver?.hasPending()) return;
  event.preventDefault();
  event.returnValue = '';
});
renderRoute();

const form = document.querySelector('#review');

/**
 * @param {ParentNode} parent
 * @param {string | undefined} group
 */
function boxesOf(parent, group) {
  return [...parent.querySelectorAll(`input[data-group="${group}"]`)].filter(
    (box) => box instanceof HTMLInputElement,
  );
}

/** @param {ParentNode} parent */
function refreshCounts(parent) {
  let total = 0;
  for (const count of parent.querySelectorAll('span[data-count]')) {
    if (count instanceof HTMLElement) {
      const ticked = boxesOf(parent, count.dataset['count']).filter((box) => box.checked).length;
      total += ticked;
      count.hidden = ticked === 0;
      count.querySelector('b')?.replaceChildren(String(ticked));
    }
  }
  parent.querySelector('[data-count-nothing]')?.toggleAttribute('hidden', total > 0);
  for (const all of parent.querySelectorAll('[data-tick-all]')) {
    if (all instanceof HTMLInputElement) {
      // Rows linked by hand have their box in another section.
      const group = boxesOf(all.closest('section') ?? parent, all.dataset['tickAll']);
      const ticked = group.filter((box) => box.checked).length;
      all.disabled = group.length === 0;
      all.checked = ticked > 0 && ticked === group.length;
      all.indeterminate = ticked > 0 && ticked < group.length;
    }
  }
}

// Every action loads a new page: what follows makes it look like the same one.
const POSITION = 'position';
const CLOSED = 'closed';

function rowsInPage() {
  return [...document.querySelectorAll('[data-row]')].filter((row) => row instanceof HTMLElement);
}

function rememberPosition() {
  const tops = rowsInPage()
    .map((row) => ({ id: row.dataset['row'] ?? '', box: row.getBoundingClientRect() }))
    .filter(({ box }) => box.height > 0 && box.bottom > 0)
    .map(({ id, box }) => [id, String(box.top)]);
  const position = new URLSearchParams([['', String(scrollY)], ...tops]);
  sessionStorage.setItem(POSITION, position.toString());
}

/** Rows come and go: the first one that is still there goes back where it was. */
function restorePosition() {
  const position = new URLSearchParams(sessionStorage.getItem(POSITION) ?? '');
  sessionStorage.removeItem(POSITION);
  const rows = new Map(rowsInPage().map((row) => [row.dataset['row'], row]));
  const [id, top] = [...position].find(([name]) => rows.has(name)) ?? [];
  const row = rows.get(id);
  if (row === undefined) {
    scrollTo(0, Number(position.get('')));
  } else {
    scrollBy(0, row.getBoundingClientRect().top - Number(top));
  }
}

function closedSections() {
  return new Set((sessionStorage.getItem(CLOSED) ?? '').split(' '));
}

function restoreSections() {
  const closed = closedSections();
  for (const section of document.querySelectorAll('details[data-section]')) {
    if (section instanceof HTMLDetailsElement) {
      section.open = !closed.has(section.dataset['section'] ?? '');
      section.addEventListener('toggle', () => {
        // Read again: a section missing from this page keeps its state.
        const names = closedSections();
        names[section.open ? 'delete' : 'add'](section.dataset['section'] ?? '');
        sessionStorage.setItem(CLOSED, [...names].join(' '));
      });
    }
  }
}

/** @param {boolean} isApplying */
function showProgress(isApplying) {
  document.querySelector('[data-applying]')?.toggleAttribute('hidden', !isApplying);
  document.querySelector('.counts')?.toggleAttribute('hidden', isApplying);
  if (isApplying) {
    document.querySelector('.bar > .message')?.remove();
  }
}

if (form instanceof HTMLFormElement) {
  restoreSections();
  restorePosition();
  form.addEventListener('change', ({ target }) => {
    if (target instanceof HTMLSelectElement && target.matches('[data-adjust]')) {
      form.requestSubmit(form.querySelector('button[value="adjust"]'));
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset['tickAll'] !== undefined) {
      for (const box of boxesOf(target.closest('section') ?? form, target.dataset['tickAll'])) {
        box.checked = target.checked;
      }
    }
    refreshCounts(form);
  });
  form.addEventListener('submit', ({ submitter }) => {
    showProgress(submitter instanceof HTMLButtonElement && submitter.value === 'apply');
    document.body.classList.add('busy');
    rememberPosition();
  });
  // Also runs when the browser restores the page after "Back".
  globalThis.addEventListener('pageshow', () => {
    document.body.classList.remove('busy');
    showProgress(false);
    refreshCounts(form);
  });
}

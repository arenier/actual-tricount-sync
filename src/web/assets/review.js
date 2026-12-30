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
      const group = boxesOf(parent, all.dataset['tickAll']);
      const ticked = group.filter((box) => box.checked).length;
      all.checked = ticked === group.length;
      all.indeterminate = ticked > 0 && ticked < group.length;
    }
  }
}

/** @param {boolean} isApplying */
function showProgress(isApplying) {
  document.querySelector('[data-applying]')?.toggleAttribute('hidden', !isApplying);
  document.querySelector('.counts')?.toggleAttribute('hidden', isApplying);
}

if (form instanceof HTMLFormElement) {
  form.addEventListener('change', ({ target }) => {
    if (target instanceof HTMLSelectElement && target.matches('[data-adjust]')) {
      form.requestSubmit(form.querySelector('button[value="adjust"]'));
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset['tickAll'] !== undefined) {
      for (const box of boxesOf(form, target.dataset['tickAll'])) {
        box.checked = target.checked;
      }
    }
    refreshCounts(form);
  });
  form.addEventListener('submit', ({ submitter }) => {
    showProgress(submitter instanceof HTMLButtonElement && submitter.value === 'apply');
    document.body.classList.add('busy');
  });
  // Also runs when the browser restores the page after "Back".
  globalThis.addEventListener('pageshow', () => {
    document.body.classList.remove('busy');
    showProgress(false);
    refreshCounts(form);
  });
}

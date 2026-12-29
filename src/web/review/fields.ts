import { html } from 'hono/html';

export type Html = ReturnType<typeof html>;

export function hiddenField(name: string, value: string): Html {
  return html`<input type="hidden" name="${name}" value="${value}" />`;
}

/** Choosing an option sends the form at once, to adjust the plan. */
export function menu(
  field: string,
  text: string,
  options: readonly (readonly [string, string])[],
): Html {
  return html`<select name="${field}" aria-label="${text}" data-adjust>
    <option value="">${text}</option>
    ${options.map(([value, label]) => html`<option value="${value}">${label}</option>`)}
  </select>`;
}

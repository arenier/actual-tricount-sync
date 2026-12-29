import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

export const IDENTICAL = 'Identical on both sides';
export const TO_TRICOUNT = 'Missing from Tricount';
export const TO_ACTUAL = 'Missing from Actual';
export const UPDATES = 'Changed in Tricount';
export const PENDING = 'For you to settle';

/** The review page, in the words of the user. */
export class Review {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  section(title: string): Locator {
    const heading = this.#page.getByRole('heading', { name: title });
    return this.#page.locator('section').filter({ has: heading });
  }

  row(title: string, text: string): Locator {
    const body = this.#page.locator('.body', { hasText: text });
    return this.section(title).locator('.row').filter({ has: body });
  }

  async expectRows(counts: Readonly<Record<string, number>>): Promise<void> {
    for (const [title, count] of Object.entries(counts)) {
      await expect(this.section(title).locator('.row')).toHaveCount(count);
    }
  }

  async expectTicked(...texts: string[]): Promise<void> {
    await expect(this.#page.locator('.counts [data-count]:visible')).toHaveText(texts);
  }

  /** Choosing sends the form, hence the wait for the new page. */
  async choose(row: Locator, menu: string, option: string): Promise<void> {
    const select = row.getByLabel(menu);
    const label = await select.locator('option', { hasText: option }).textContent();
    await this.#afterReload(async () => {
      await select.selectOption({ label: label ?? '' });
    });
  }

  async link(title: string, text: string, option: string): Promise<void> {
    await this.choose(this.row(title, text), 'Link to…', option);
  }

  async separate(text: string): Promise<void> {
    const button = this.row(IDENTICAL, text).getByRole('button');
    await this.#afterReload(async () => button.click());
  }

  async confirm(): Promise<void> {
    const button = this.#page.getByRole('button', { name: 'Confirm' });
    await this.#afterReload(async () => button.click());
  }

  async #afterReload(action: () => Promise<unknown>): Promise<void> {
    const loaded = this.#page.waitForEvent('load');
    await action();
    await loaded;
  }
}

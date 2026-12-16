import { expect, type Page } from '@playwright/test';

/** The agent's account list in Settings, opened. */
export const openAccounts = async (page: Page, agent: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Agents' }).click();
  const head = page.getByRole('button', { name: new RegExp(`^${agent}`), expanded: false });
  const list = page.getByRole('region', { name: `${agent} accounts` });
  await expect(head.or(list)).toBeVisible();
  if (await head.isVisible()) await head.click();
  return list;
};
export const closeSettings = (page: Page) =>
  page.getByRole('button', { name: 'Close settings' }).click();
export const addAccount = async (page: Page, agent: string, who: string) => {
  const list = await openAccounts(page, agent);
  await list.getByRole('button', { name: 'Add account' }).click();
  await list.getByLabel('Code from the page').fill(who);
  await list.getByRole('button', { name: 'Send' }).click();
  await expect(list.getByRole('group')).toBeHidden();
  return list;
};

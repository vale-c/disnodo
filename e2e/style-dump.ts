import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

/**
 * Every computed style and box in the window, keyed by position in the tree, so
 * a dump from before a change can be compared with one from after. The terminal
 * screen is left out: its rows change with every run.
 */
export async function dumpStyles(page: Page, path: string): Promise<void> {
  const dump = await page.evaluate(() => {
    const place = (node: Element): string => {
      const steps: string[] = [];
      for (let at: Element | null = node; at && at !== document.body; at = at.parentElement) {
        const index = [...(at.parentElement?.children ?? [])].indexOf(at);
        steps.unshift(`${at.tagName.toLowerCase()}:${index}`);
      }
      return steps.join('/');
    };
    const read = (style: CSSStyleDeclaration): Record<string, string> =>
      Object.fromEntries([...style].map((name) => [name, style.getPropertyValue(name)]));

    const found: Record<string, Record<string, string>> = {};
    for (const node of document.body.querySelectorAll('*')) {
      if (node.closest('script, style')) continue;
      if (node.parentElement?.closest('[data-testid="terminal"]')) continue;
      const key = place(node);
      const { x, y, width, height } = node.getBoundingClientRect();
      found[key] = {
        ...read(getComputedStyle(node)),
        box: [x, y, width, height].map((value) => Math.round(value * 100) / 100).join(' '),
      };
      for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(node, pseudo);
        if (style.content !== 'none') found[`${key}${pseudo}`] = read(style);
      }
    }
    return found;
  });
  await writeFile(path, JSON.stringify(dump));
}

import { describe, expect, it } from 'vitest';
import { formatInspectPrompt, type ElementDetails } from './inspect';

const element: ElementDetails = {
  selector: 'main > section.card:nth-of-type(2) > button',
  tag: 'button',
  id: '',
  classes: ['cta'],
  text: 'Upgrade\u001b[201~\u0003 now',
  html: '<button class="cta">Upgrade\u001b[201~\r\nnow</button>',
  rect: { x: 10.4, y: 20.6, width: 107.2, height: 31 },
  viewport: { width: 390, height: 800 },
  styles: [
    ['display', 'inline-block'],
    ['color', 'rgb(255, 255, 255)'],
  ],
  sources: ['data-inspector-relative-path="src/Plans.tsx" (on section, 1 up)'],
  role: 'button',
  name: 'Upgrade now',
};

describe('formatInspectPrompt', () => {
  const prompt = formatInspectPrompt({
    note: 'Make it wider\nand blue',
    url: 'http://localhost:5173/plans',
    viewport: 'mobile',
    element,
    screenshot: '/work/.disnodo/inspect/shot.png',
    errors: [
      {
        message: 'TypeError: x is undefined',
        source: 'http://localhost:5173/src/a.ts:3',
        count: 2,
      },
    ],
  });

  it('types nothing from the page that a terminal would read as a key', () => {
    // eslint-disable-next-line no-control-regex
    expect(prompt).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
    expect(prompt).toContain('Text: "Upgrade [201~ now"');
    expect(prompt).toContain('<button class="cta">Upgrade[201~\nnow</button>');
  });
});

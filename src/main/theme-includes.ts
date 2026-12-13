import { WorkspaceError } from '../core/workspace/errors';

export const themeIncludeDepth = 8;

export function mergeThemeInclude(
  base: Record<string, unknown>,
  child: Record<string, unknown>,
): Record<string, unknown> {
  if (typeof base['tokenColors'] === 'string' || typeof child['tokenColors'] === 'string')
    throw new WorkspaceError('Inline external TextMate files before importing this theme.');
  const mergeable = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rules = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return {
    name: child['name'],
    type: child['type'] ?? base['type'],
    colors: { ...mergeable(base['colors']), ...mergeable(child['colors']) },
    tokenColors: [...rules(base['tokenColors']), ...rules(child['tokenColors'])],
  };
}

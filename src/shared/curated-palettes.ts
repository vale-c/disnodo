import { codeScopes, type SyntaxColours } from './resolve-theme';
import type { Palette } from './themes';

export function withSyntax(palette: Palette, syntaxColours: SyntaxColours): Palette {
  const roles = Object.keys(codeScopes) as (keyof SyntaxColours)[];
  return {
    ...palette,
    syntaxColours,
    tokenColors: roles.map((role) => ({
      scope: [...codeScopes[role]],
      settings: {
        foreground: syntaxColours[role],
        ...(role === 'comment' && { fontStyle: 'italic' }),
      },
    })),
  };
}

export const disnodoDark = withSyntax(
  {
    bg: '#111116',
    surface: '#1b1b23',
    fg: '#e5e3eb',
    dim: '#ada9b8',
    faint: '#858190',
    line: '#30303a',
    accent: '#b7a5ef',
    red: '#f28796',
    green: '#8dd8b1',
    yellow: '#e8c179',
    blue: '#98baf0',
    magenta: '#d6a5e8',
    cyan: '#8acccf',
    orange: '#e6ab83',
    syntax: 'disnodo-dark',
  },
  {
    keyword: '#c4b0f2',
    string: '#a6d6ba',
    constant: '#edb18d',
    escape: '#8acccf',
    comment: '#9995a6',
    function: '#a9c5f3',
    type: '#e2c690',
    tag: '#e9a1ae',
    property: '#b1c8cc',
  },
);

export const disnodoLight = withSyntax(
  {
    bg: '#eeeef2',
    surface: '#fafafc',
    fg: '#23222c',
    dim: '#555362',
    faint: '#74717f',
    line: '#dcdbe3',
    accent: '#6343ba',
    red: '#a72e47',
    green: '#266746',
    yellow: '#77531a',
    blue: '#305d9e',
    magenta: '#85418a',
    cyan: '#28636e',
    orange: '#914b2d',
    syntax: 'disnodo-light',
  },
  {
    keyword: '#6543af',
    string: '#2a664a',
    constant: '#8c4a31',
    escape: '#266275',
    comment: '#625e6d',
    function: '#305b96',
    type: '#77531a',
    tag: '#a33850',
    property: '#3e596d',
  },
);

export const gruvboxDark = withSyntax(
  {
    bg: '#211f1c',
    surface: '#2c2823',
    fg: '#ebdbb2',
    dim: '#c4b598',
    faint: '#a39580',
    line: '#443d33',
    accent: '#a9c38b',
    red: '#f18770',
    green: '#bac066',
    yellow: '#e9bb63',
    blue: '#a0bab3',
    magenta: '#d596a7',
    cyan: '#9fbea1',
    orange: '#e9a16c',
    syntax: 'gruvbox-dark',
  },
  {
    keyword: '#f18770',
    string: '#c7c875',
    constant: '#dba1b1',
    escape: '#e9a16c',
    comment: '#b0a18a',
    function: '#9fbea1',
    type: '#e9bb63',
    tag: '#a9c38b',
    property: '#cfc0a0',
  },
);

export const nightOwl = withSyntax(
  {
    bg: '#011627',
    surface: '#0d2437',
    fg: '#d6deeb',
    dim: '#a5b6c8',
    faint: '#8298af',
    line: '#203b50',
    accent: '#7fdbca',
    red: '#f07778',
    green: '#84cea8',
    yellow: '#dbc990',
    blue: '#98baff',
    magenta: '#c792ea',
    cyan: '#7fdbca',
    orange: '#f3a286',
    syntax: 'night-owl',
  },
  {
    keyword: '#c792ea',
    string: '#ecc48d',
    constant: '#f3a286',
    escape: '#94c9f5',
    comment: '#90a7ab',
    function: '#98baff',
    type: '#7fdbca',
    tag: '#8acae9',
    property: '#b3c9f0',
  },
);

export const flexokiLight = withSyntax(
  {
    bg: '#f2f0e5',
    surface: '#fffcf0',
    fg: '#282726',
    dim: '#575653',
    faint: '#706d64',
    line: '#dedacc',
    accent: '#176a63',
    red: '#af3029',
    green: '#536713',
    yellow: '#7e5d09',
    blue: '#205ea6',
    magenta: '#a02f6f',
    cyan: '#176a63',
    orange: '#974218',
    syntax: 'flexoki-light',
  },
  {
    keyword: '#536713',
    string: '#176a63',
    constant: '#5e409d',
    escape: '#20558d',
    comment: '#625f58',
    function: '#974218',
    type: '#7a590e',
    tag: '#af3029',
    property: '#205797',
  },
);

import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/**
 * Code colours come from the palette's own variables, so the editor follows a theme or an
 * appearance change without being rebuilt, and matches the terminal beside it.
 */
const highlight = HighlightStyle.define([
  {
    tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword],
    color: 'var(--palette-magenta)',
  },
  { tag: [t.string, t.special(t.string), t.character], color: 'var(--palette-green)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit], color: 'var(--palette-orange)' },
  { tag: [t.regexp, t.escape, t.url], color: 'var(--palette-cyan)' },
  { tag: t.comment, color: 'var(--text-faint)', fontStyle: 'italic' },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    color: 'var(--palette-blue)',
  },
  {
    tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName)],
    color: 'var(--palette-yellow)',
  },
  { tag: [t.tagName, t.labelName], color: 'var(--palette-red)' },
  { tag: [t.attributeName, t.propertyName], color: 'var(--palette-cyan)' },
  { tag: [t.heading], color: 'var(--palette-blue)', fontWeight: '600' },
  { tag: t.link, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.meta, t.processingInstruction, t.documentMeta], color: 'var(--text-tertiary)' },
  { tag: t.invalid, color: 'var(--palette-red)' },
]);

const theme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--text-primary)',
    backgroundColor: 'transparent',
    fontSize: 'calc(var(--mono-size) - 1px)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: 'calc(var(--mono-size) + 6px)',
    overscrollBehavior: 'contain',
  },
  '.cm-content': { padding: 'var(--space-1) 0 var(--space-5)', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 var(--space-3) 0 var(--space-2)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 18%, transparent) !important',
  },
  '&.cm-focused .cm-selectionBackground': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 28%, transparent) !important',
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in oklab, var(--text-primary) 4%, transparent)' },
  '.cm-gutters': {
    border: 'none',
    backgroundColor: 'transparent',
    color: 'var(--text-faint)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 var(--space-1) 0 var(--space-3)',
    minWidth: '3ch',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-secondary)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in oklab, var(--accent) 22%, transparent)',
    outline: 'none',
  },
  '.cm-searchMatch': {
    backgroundColor: 'color-mix(in oklab, var(--palette-yellow) 28%, transparent)',
    borderRadius: '2px',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'color-mix(in oklab, var(--palette-orange) 45%, transparent)',
  },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in oklab, var(--accent) 14%, transparent)' },
  '.cm-specialChar': { color: 'var(--palette-red)' },
  // The search row reads as part of the panel: one line of fields, quiet controls.
  '.cm-panels': {
    backgroundColor: 'var(--surface-raised)',
    color: 'var(--text-secondary)',
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--text-sm)',
  },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border-subtle)' },
  '.cm-panel.cm-search': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 6px',
    padding: '6px var(--space-8, 32px) 6px var(--space-3)',
  },
  '.cm-panel.cm-search br': { display: 'none' },
  '.cm-panel.cm-search label': { display: 'flex', alignItems: 'center', gap: '4px', margin: 0 },
  '.cm-panel.cm-search input[type=checkbox]': { margin: 0, accentColor: 'var(--accent)' },
  '.cm-textfield': {
    height: '24px',
    margin: 0,
    padding: '0 var(--space-2)',
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-sm)',
    backgroundColor: 'var(--surface-base)',
    color: 'var(--text-primary)',
    fontFamily: 'var(--font-mono)',
    fontSize: 'calc(var(--mono-size) - 1px)',
  },
  '.cm-textfield:focus': { outline: '2px solid var(--focus-ring)', outlineOffset: '-1px' },
  '.cm-button': {
    height: '24px',
    margin: 0,
    padding: '0 var(--space-2)',
    border: 'none',
    borderRadius: 'var(--radius-sm)',
    backgroundImage: 'none',
    backgroundColor: 'transparent',
    color: 'var(--text-secondary)',
    font: 'inherit',
    textTransform: 'none',
  },
  '.cm-button:hover': { backgroundColor: 'var(--surface-hover)', color: 'var(--text-primary)' },
  '.cm-button:active': { backgroundImage: 'none' },
  '.cm-panel.cm-search [name=close]': {
    top: '50%',
    right: 'var(--space-2)',
    transform: 'translateY(-50%)',
    padding: '0 6px',
    borderRadius: 'var(--radius-sm)',
    color: 'var(--text-tertiary)',
    fontSize: '16px',
  },
  '.cm-tooltip': {
    border: '1px solid var(--border-subtle)',
    borderRadius: 'var(--radius-md)',
    backgroundColor: 'var(--surface-raised)',
    color: 'var(--text-primary)',
  },
});

/** Leading whitespace the file already uses, so Tab indents the way its author does. */
function unitOf(text: string): string {
  const indent = /^([ \t]+)\S/m.exec(text)?.[1];
  if (!indent) return '  ';
  if (indent.startsWith('\t')) return '\t';
  return indent.length >= 4 && indent.length % 4 === 0 ? '    ' : '  ';
}

export interface EditorHandlers {
  readonly save: () => boolean;
  readonly back: () => boolean;
}

export const languageSlot = new Compartment();
export const readOnlySlot = new Compartment();

export function editorExtensions(text: string, readOnly: boolean, on: EditorHandlers): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    indentUnit.of(unitOf(text)),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    // The search row's words, capitalised like the app's own buttons.
    EditorState.phrases.of({
      next: 'Next',
      previous: 'Previous',
      all: 'All',
      'match case': 'Match case',
      regexp: 'Regexp',
      'by word': 'By word',
      replace: 'Replace',
      'replace all': 'Replace all',
    }),
    syntaxHighlighting(highlight),
    // The editor writes the line ending the file uses.
    ...(text.includes('\r\n') ? [EditorState.lineSeparator.of('\r\n')] : []),
    Prec.highest(keymap.of([{ key: 'Mod-s', run: on.save, preventDefault: true }])),
    keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    // Below search, so Escape first closes the search row, then leaves the file.
    Prec.lowest(keymap.of([{ key: 'Escape', run: on.back }])),
    languageSlot.of([]),
    // Read-only still takes focus, so a file that cannot be saved can be searched and copied.
    readOnlySlot.of(EditorState.readOnly.of(readOnly)),
    theme,
  ];
}

/** Loads the language that colours `path`, by its name, or nothing for an unknown kind. */
export async function languageFor(path: string): Promise<Extension> {
  const description = LanguageDescription.matchFilename(languages, path);
  return description ? await description.load() : [];
}

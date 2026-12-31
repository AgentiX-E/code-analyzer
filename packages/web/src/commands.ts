// @code-analyzer/web — the command palette catalogue and its pure helpers
//
// The palette lists three families and nothing hand-written: the thirteen tabs from the navigation table, the six
// quick actions the Overview already offers, and the sample questions the Ask panel suggests. Every item names the
// tab it opens; a question item also carries the text it hands to the Ask panel. A query that matches no command
// is still a query: `searchCommand` turns whatever the reader typed into one more row that opens Search with that
// text, so the keyboard door never ends in a dead end.

import { QUICK_ACTIONS } from './overview';
import { SAMPLE_QUESTIONS } from './sample-questions';
import { TAB_LABELS, TAB_ORDER, type Tab } from './tabs';

export type CommandKind = 'tab' | 'action' | 'question' | 'search';

export interface CommandItem {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly kind: CommandKind;
  readonly tab: Tab;
  /** Set on a question item: the Ask panel receives this text when the item runs. */
  readonly question?: string;
  /** Set on the code-search row: Search opens with this text typed into its box. */
  readonly query?: string;
}

export const COMMAND_ITEMS: readonly CommandItem[] = [
  ...TAB_ORDER.map((tab): CommandItem => ({
    id: `tab:${tab}`,
    label: TAB_LABELS[tab],
    hint: 'Open the tab',
    kind: 'tab',
    tab,
  })),
  ...QUICK_ACTIONS.map((action): CommandItem => ({
    id: `action:${action.tab}:${action.label}`,
    label: action.label,
    hint: `Quick action · ${TAB_LABELS[action.tab]}`,
    kind: 'action',
    tab: action.tab,
  })),
  ...SAMPLE_QUESTIONS.map((question, index): CommandItem => ({
    id: `question:${String(index)}`,
    label: question,
    hint: 'Ask this question',
    kind: 'question',
    tab: 'ask',
    question,
  })),
];

/** Fold text to the form every comparison uses: lowercase, whitespace collapsed. */
function fold(text: string): string {
  return text.toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * The items that match every whitespace-separated token of the query, in catalogue order; an empty query matches
 * everything. The search reads the label, the hint and the kind, so "tab ask" and "question" both narrow the list.
 */
export function filterCommands(
  items: readonly CommandItem[],
  query: string,
): readonly CommandItem[] {
  const tokens = fold(query)
    .split(' ')
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return items;
  return items.filter((item) => {
    const haystack = fold(`${item.label} ${item.hint} ${item.kind}`);
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Move a selection by `delta` within `count` rows, wrapping at both ends; an empty list has no selection (0). */
export function moveSelection(index: number, delta: number, count: number): number {
  if (count === 0) return 0;
  return (index + delta + count) % count;
}

/**
 * The code-search row for a query: the trimmed text when it is non-blank, null otherwise. The row is appended
 * after the catalogue's matches, so Enter still runs the first matching command and the search row is one arrow
 * down or one click away.
 */
export function searchCommand(query: string): CommandItem | null {
  const trimmed = query.trim();
  if (trimmed === '') return null;
  return {
    id: 'search:codebase',
    label: `Search the codebase for “${trimmed}”`,
    hint: 'Search · open Search with this text typed in',
    kind: 'search',
    tab: 'search',
    query: trimmed,
  };
}

/**
 * Every row the palette shows for a query: the catalogue's matches, then the code-search row when there is one.
 * A blank query matches the whole catalogue and a non-blank one always carries the search row, so the list is
 * never empty.
 */
export function paletteRows(query: string): readonly CommandItem[] {
  const extra = searchCommand(query);
  if (extra === null) return COMMAND_ITEMS;
  return [...filterCommands(COMMAND_ITEMS, query), extra];
}

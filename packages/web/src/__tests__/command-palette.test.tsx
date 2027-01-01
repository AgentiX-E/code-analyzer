// @code-analyzer/web — the command palette and its catalogue tests
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  COMMAND_ITEMS,
  filterCommands,
  moveSelection,
  paletteRows,
  searchCommand,
} from '../commands';
import CommandPalette from '../components/CommandPalette';

const labelsOf = (items: readonly { label: string }[]): string[] => items.map((item) => item.label);

describe('the command catalogue', () => {
  it('holds every tab, every quick action and every sample question in that order', () => {
    expect(COMMAND_ITEMS).toHaveLength(14 + 6 + 3);
    expect(COMMAND_ITEMS[0]?.id).toBe('tab:overview');
    expect(new Set(COMMAND_ITEMS.map((item) => item.id)).size).toBe(COMMAND_ITEMS.length);
    const questions = COMMAND_ITEMS.filter((item) => item.kind === 'question');
    expect(questions).toHaveLength(3);
    expect(questions.every((item) => item.tab === 'ask' && (item.question?.length ?? 0) > 10)).toBe(
      true,
    );
  });

  it('returns every item for an empty or whitespace query', () => {
    expect(filterCommands(COMMAND_ITEMS, '')).toHaveLength(23);
    expect(filterCommands(COMMAND_ITEMS, '   ')).toHaveLength(23);
  });

  it('narrows to the tab and the quick action that read the same word', () => {
    const matches = filterCommands(COMMAND_ITEMS, 'dead');
    expect(labelsOf(matches)).toEqual(['Dead Code', 'Find dead code']);
  });

  it('matches every token of a multi-word query across label, hint and kind', () => {
    expect(labelsOf(filterCommands(COMMAND_ITEMS, 'tab ask'))).toEqual(['Ask']);
    // The three sample questions plus the quick action whose label reads "Ask a question".
    expect(labelsOf(filterCommands(COMMAND_ITEMS, 'question'))).toHaveLength(4);
    expect(filterCommands(COMMAND_ITEMS, 'question ask this')).toHaveLength(3);
    expect(filterCommands(COMMAND_ITEMS, 'nothing-matches-this')).toHaveLength(0);
  });

  it('moves a selection with wrapping and keeps an empty list at zero', () => {
    expect(moveSelection(0, 1, 3)).toBe(1);
    expect(moveSelection(2, 1, 3)).toBe(0);
    expect(moveSelection(0, -1, 3)).toBe(2);
    expect(moveSelection(4, 1, 0)).toBe(0);
  });

  it('turns a non-blank query into one code-search row and none for a blank one', () => {
    expect(searchCommand('')).toBeNull();
    expect(searchCommand('   ')).toBeNull();
    const row = searchCommand('  createOrder  ');
    expect(row).toEqual({
      id: 'search:codebase',
      label: 'Search the codebase for “createOrder”',
      hint: 'Search · open Search with this text typed in',
      kind: 'search',
      tab: 'search',
      query: 'createOrder',
    });
  });

  it('appends the code-search row after the catalogue matches and omits it for a blank query', () => {
    expect(paletteRows('   ')).toHaveLength(23);
    const rows = paletteRows('dead');
    expect(labelsOf(rows)).toEqual([
      'Dead Code',
      'Find dead code',
      'Search the codebase for “dead”',
    ]);
    expect(rows[2]?.kind).toBe('search');
    const unmatched = paletteRows('createOrder');
    expect(labelsOf(unmatched)).toEqual(['Search the codebase for “createOrder”']);
  });
});

describe('the command palette', () => {
  it('lists the whole catalogue, focuses the input and marks the first row active', () => {
    render(<CommandPalette onClose={vi.fn()} onRun={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText('Search commands'));
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(23);
    expect(rows[0]?.getAttribute('aria-current')).toBe('true');
    expect(rows[1]?.getAttribute('aria-current')).toBeNull();
  });

  it('moves with the arrow keys, wraps both ways and runs the active row with Enter', () => {
    const onRun = vi.fn();
    render(<CommandPalette onClose={vi.fn()} onRun={onRun} />);
    const input = screen.getByLabelText('Search commands');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(screen.getAllByRole('button')[22]?.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getAllByRole('button')[0]?.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRun).toHaveBeenCalledWith(COMMAND_ITEMS[1]);
  });

  it('filters as the reader types and resets the active row to the first match', () => {
    const onRun = vi.fn();
    render(<CommandPalette onClose={vi.fn()} onRun={onRun} />);
    const input = screen.getByLabelText('Search commands');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.change(input, { target: { value: 'dead' } });
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute('aria-current')).toBe('true');
    expect(within(rows[0]!).getByText('Dead Code')).toBeInTheDocument();
    expect(rows[2]?.textContent).toContain('Search the codebase for “dead”');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRun).toHaveBeenCalledWith(COMMAND_ITEMS.find((item) => item.id === 'tab:dead-code'));
  });

  it('offers the typed query itself as a search row and runs it with Enter', () => {
    const onRun = vi.fn();
    render(<CommandPalette onClose={vi.fn()} onRun={onRun} />);
    const input = screen.getByLabelText('Search commands');
    fireEvent.change(input, { target: { value: 'createOrder' } });
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText('Search the codebase for “createOrder”')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRun).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'search', tab: 'search', query: 'createOrder' }),
    );
  });

  it('runs a row on hover then click, and keeps the dialog open when it is clicked', () => {
    const onRun = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette onClose={onClose} onRun={onRun} />);
    const rows = screen.getAllByRole('button');
    fireEvent.mouseEnter(rows[3]!);
    expect(rows[3]?.getAttribute('aria-current')).toBe('true');
    fireEvent.click(rows[3]!);
    expect(onRun).toHaveBeenCalledWith(COMMAND_ITEMS[3]);
    fireEvent.click(screen.getByRole('dialog', { name: 'Command palette' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape and on a click on the backdrop', () => {
    const onClose = vi.fn();
    const { container } = render(<CommandPalette onClose={onClose} onRun={vi.fn()} />);
    fireEvent.keyDown(screen.getByLabelText('Search commands'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    const backdrop = container.querySelector('.command-palette__backdrop');
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('never ends in an empty list: an unmatched query keeps its one code-search row', () => {
    const onRun = vi.fn();
    render(<CommandPalette onClose={vi.fn()} onRun={onRun} />);
    const input = screen.getByLabelText('Search commands');
    fireEvent.change(input, { target: { value: 'no-such-command' } });
    const rows = screen.getAllByRole('button');
    expect(rows).toHaveLength(1);
    expect(
      within(rows[0]!).getByText('Search the codebase for “no-such-command”'),
    ).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getAllByRole('button')[0]).toHaveAttribute('aria-current', 'true');
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(onRun).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRun).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'search', query: 'no-such-command' }),
    );
  });
});

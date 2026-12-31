// @code-analyzer/web — the command palette
//
// The shell's keyboard-first door: Ctrl/⌘+K opens a searchable list of every tab, the six quick actions and the
// sample questions. Arrow keys move, Enter runs the active row, Escape closes. The palette owns no navigation
// itself — it hands the chosen item to the shell, which owns the active tab and any question to prefill.

import React, { useEffect, useMemo, useRef, useState } from 'react';

import { COMMAND_ITEMS, filterCommands, moveSelection, type CommandItem } from '../commands';

export interface CommandPaletteProps {
  /** Close without running an item. */
  onClose: () => void;
  /** Run an item: the shell switches tab and hands a question to Ask when there is one. */
  onRun: (item: CommandItem) => void;
}

const CommandPalette: React.FC<CommandPaletteProps> = ({ onClose, onRun }) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => filterCommands(COMMAND_ITEMS, query), [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const move = (delta: number): void => {
    setActive((current) => moveSelection(current, delta, matches.length));
  };

  const choose = (item: CommandItem | undefined): void => {
    if (item !== undefined) onRun(item);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(matches[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="command-palette__backdrop" onClick={onClose} role="presentation">
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={handleKeyDown}
        onClick={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="command-palette__input"
          aria-label="Search commands"
          placeholder="Jump to a tab, an action or a question"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
        {matches.length === 0 ? (
          <p className="command-palette__empty" aria-live="polite">
            No command matches “{query}”.
          </p>
        ) : (
          <ul className="command-palette__list" aria-label="Commands">
            {matches.map((item, index) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={
                    index === active ? 'command-palette__item is-active' : 'command-palette__item'
                  }
                  aria-current={index === active ? 'true' : undefined}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(item)}
                >
                  <span className="command-palette__label">{item.label}</span>
                  <span className="command-palette__hint">{item.hint}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <footer className="command-palette__footer">↑ ↓ move · Enter open · Esc close</footer>
      </div>
    </div>
  );
};

export default CommandPalette;

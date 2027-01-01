// **A register nobody can interrogate is a table, and a page nobody renders is a page that drifts.** The register states
// forty capabilities across four axes, and the question that decides what the next iteration builds - *which capabilities
// have no end-to-end case* - is a filter, not a scan. So the page is generated from the table rather than written beside
// it, and these cases hold the two properties that make that safe:
//
//   1. **The page is self-contained.** No `script src`, no `link href`, no `fetch`: the repository's own rule for the
//      report it ships to users, applied to its own documentation. A page that needed the network to answer a click would
//      fail the first time it was emailed.
//   2. **The renderer refuses input it cannot parse.** An empty page and a register with nothing in it look identical, and
//      the difference is whether the table format changed under a renderer that did not notice.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import type { RegisterRow } from '../../../scripts/capability-register.mjs';
import {
  count,
  main,
  page,
  parseRows,
  plain,
  provenance,
  render,
  state,
} from '../../../scripts/capability-register.mjs';

const ROOT = join(__dirname, '..', '..', '..');
const REGISTER = join(ROOT, 'docs', 'CAPABILITY-REGISTER.md');
const MARKDOWN = readFileSync(REGISTER, 'utf8');
const ROWS = parseRows(MARKDOWN);

/** The register's own table, one column per field, written the way the formatter leaves it: padded. */
const TABLE = [
  '| #   | Capability | Surface | Ships at | Unit | End-to-end | State |',
  '| --- | ---------- | ------- | -------- | ---- | ---------- | ----- |',
  '| 1   | A thing    | CLI     | O        | —    | a-case     | DONE  |',
  '| 2   | Another    | MCP     | C        | u    | —          | NONE  |',
].join('\n');

const scratch = mkdtempSync(join(tmpdir(), 'register-page-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the register is read, not assumed', () => {
  it('finds every row of the committed register', () => {
    // **The number of rows is the document's, not this file's.** A literal here goes red every time a capability is
    // registered - which is the event the register exists for - and the repair is always to retype the literal, so the
    // assertion stops being about the parser the moment it is convenient to change it. **The independent count is a
    // regex over the same text**: a parser that drops a row is then a difference between two readings of one file
    // rather than a difference between a file and a number somebody remembered.
    const numbered = MARKDOWN.match(/^\s*\|\s*\d+\s*\|/gm) ?? [];
    expect(ROWS.length).toBe(numbered.length);
    expect(ROWS.length).toBeGreaterThan(40);
    expect(new Set(ROWS.map((row) => row.id)).size).toBe(ROWS.length);
  });

  it('keeps the section each row belongs to, so the page can group them by user story', () => {
    expect(new Set(ROWS.map((row) => row.section)).size).toBeGreaterThan(5);
    expect(ROWS[0]?.section).toBe('developer opening a pull request, I want a review I can act on');
  });

  it('reads a padded table, which is what the formatter produces', () => {
    // **The first version of this parser required a single space after the pipe and found zero rows** after one
    // `prettier --write`: the columns are aligned, and a parser that only understood its own spacing would have shipped
    // an empty page as a green build.
    expect(parseRows(TABLE)).toHaveLength(2);
  });

  it('ignores a line that is not a numbered row', () => {
    expect(parseRows(`${TABLE}\n| not a row |`).length).toBe(2);
  });

  it('drops the emphasis and the backticks, so a cell renders as text', () => {
    expect(plain('**A comment quotes** the `code`')).toBe('A comment quotes the code');
  });

  it.each([
    ['**O**', 'O'],
    ['O', 'O'],
    ['**C (Qodana, Sonar)**', 'C'],
    ['P', 'P'],
    ['C (Sourcegraph)', 'C'],
  ])('reads the provenance of %s as %s', (cell, expected) => {
    expect(provenance(cell)).toBe(expected);
  });

  it.each([
    ['DONE', 'DONE'],
    ['DONE (§148)', 'DONE'],
    ['**PART — no E2E**', 'PART'],
    ['**NONE — planned**', 'NONE'],
    ['a state word this register does not use', 'PART'],
  ])('reads the state of %s as %s', (cell, expected) => {
    expect(state(cell)).toBe(expected);
  });
});

describe('the page', () => {
  const html = page(ROWS);

  it('is self-contained: no external script, stylesheet or request', () => {
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+href=/);
    expect(html).not.toContain('fetch(');
    expect(html).not.toContain('cdn.');
  });

  it('carries every row, with the filters the four axes imply', () => {
    expect(html.match(/data-state=/g)?.length).toBe(ROWS.length);
    expect(html).toContain('data-filter="no-e2e"');
    expect(html).toContain('data-filter="C"');
  });

  it('says a missing case is missing rather than leaving the cell blank', () => {
    // **R-348 closed the last four gaps (41, 42, 44, 64), so the committed page has no missing cell left.** The
    // renderer's placeholder is exercised on a row that is deliberately missing one, so a future row without a case
    // is still shown as missing rather than blank.
    expect(html).not.toContain('<span class="none">no end-to-end case</span>');
    const gap: RegisterRow = { ...ROWS[0]!, id: '999', e2e: '—' };
    expect(page([...ROWS, gap])).toContain('<span class="none">no end-to-end case</span>');
  });

  it('marks each row with its state and its provenance, so a filter is a click', () => {
    expect(html).toContain('data-who="O"');
    // R-198 / §204 retired the register's only `NONE` row (formal cross-check, now DONE). The filter
    // axis still exists, but no row may still claim NONE — a stale NONE here would mean the page was
    // generated from a register older than the one §8 counts.
    expect(html).toContain('data-state="DONE"');
    expect(html).not.toContain('data-state="NONE"');
  });

  it('recounts §8 from the table, so the summary cannot disagree with the rows it summarises', () => {
    // **The one paragraph in this file that was typed rather than computed**, and it was wrong: the block said
    // `end-to-end 41` while the table held thirty-eight, because every round added a row and incremented a number by eye.
    // The rule is stated here once and applied to the same parse the page uses.
    const hasCase = (cell: string) => /`[^`]+`/u.test(cell) && !cell.startsWith('—');
    const tally = { DONE: 0, PART: 0, NONE: 0 } as Record<string, number>;
    const who = { O: 0, P: 0, C: 0 } as Record<string, number>;
    let unit = 0;
    let e2e = 0;
    for (const row of ROWS) {
      // **The renderer's own reading of a status**, rather than a second rule here: a cell like `` `DONE` (§163) `` is
      // `DONE` to `state()` and would be nothing to a `split()` that kept the backticks.
      const state_ = state(String(row.status ?? ''));
      if (state_ in tally) tally[state_] = (tally[state_] ?? 0) + 1;
      const side = String(row.who ?? '')
        .replace(/[*`]/gu, '')
        .charAt(0);
      if (side in who) who[side] = (who[side] ?? 0) + 1;
      if (hasCase(String(row.unit ?? ''))) unit += 1;
      if (hasCase(String(row.e2e ?? ''))) e2e += 1;
    }
    const section = MARKDOWN.slice(MARKDOWN.indexOf('## 8. Coverage, counted'));
    // **The label is the row's first cell with its emphasis stripped**, because the block writes `**\`O\` ours-only**` and
    // a pattern anchored on the pipe would have to spell out every decoration a later edit might add.
    const row = (label: string): number => {
      for (const line of section.split('\n')) {
        if (!line.startsWith('|')) continue;
        const cells = line.split('|').slice(1, -1);
        const first = String(cells[0] ?? '')
          .replace(/[*`]/gu, '')
          .trim();
        if (first !== label) continue;
        return Number(String(cells[1] ?? '').trim());
      }
      expect.fail(`no row labelled ${label}`);
      return Number.NaN;
    };
    expect(row('DONE')).toBe(tally['DONE']);
    expect(row('PART')).toBe(tally['PART']);
    expect(row('NONE')).toBe(tally['NONE']);
    expect(row('with an end-to-end case')).toBe(e2e);
    expect(row('with a unit case')).toBe(unit);
    expect(row('O ours-only')).toBe(who['O']);
    expect(row('P public')).toBe(who['P']);
    expect(row('C competitor-only')).toBe(who['C']);
    expect((tally['DONE'] ?? 0) + (tally['PART'] ?? 0) + (tally['NONE'] ?? 0)).toBe(ROWS.length);
  });

  it('recounts the per-story split and the two-rule sentence, so neither can drift by hand', () => {
    // **The story table and the sentence beside it were typed by hand and drifted for four rounds.** Every round added a
    // row to one story and no one incremented the split; by R-340 the table claimed story 1 held thirty-five rows while
    // the parser read forty-four, and the prose claimed four complete stories while three were. The aggregate block was
    // covered, the split was not, so a reader comparing the two halves of §8 saw them disagree and had no way to know
    // which to believe. The rule is the same as the aggregate: compute it from the parse the page uses.
    const hasCase = (cell: string) => /`[^`]+`/u.test(cell) && !cell.startsWith('—');
    const sections = [...new Set(ROWS.map((row) => String(row.section)))];
    const live = sections.map((section) => {
      const own = ROWS.filter((row) => String(row.section) === section);
      const side = (want: string) =>
        own.filter(
          (row) =>
            String(row.who ?? '')
              .replace(/[*`]/gu, '')
              .trim()
              .charAt(0) === want,
        ).length;
      return {
        rows: own.length,
        DONE: own.filter((row) => state(String(row.status ?? '')) === 'DONE').length,
        PART: own.filter((row) => state(String(row.status ?? '')) === 'PART').length,
        O: side('O'),
        P: side('P'),
        C: side('C'),
        e2e: own.filter((row) => hasCase(String(row.e2e ?? ''))).length,
        unit: own.filter((row) => hasCase(String(row.unit ?? ''))).length,
      };
    });

    const block = MARKDOWN.slice(
      MARKDOWN.indexOf('## 8. Coverage, counted'),
      MARKDOWN.indexOf('## 9. '),
    );
    const lines = block.split('\n').filter((line) => line.startsWith('|'));
    const cellsOf = (line: string) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.replace(/[*`]/gu, '').trim());
    const numbers = (line: string) => cellsOf(line).slice(1).map(Number);
    const storyLines = lines.filter((line) => /^\|\s*\d+\.\s/u.test(line));
    expect(storyLines).toHaveLength(sections.length);
    storyLines.forEach((line, index) => {
      const own = live[index];
      expect(own).toBeDefined();
      const [rows, done, part, o, p, c, e2e, unit] = numbers(line);
      expect({ rows, DONE: done, PART: part, O: o, P: p, C: c, e2e, unit }).toEqual(own);
    });
    const totalLine = lines.find((line) => /^\|\s*(?:\*\*)?total(?:\*\*)?\s*\|/u.test(line));
    expect(totalLine).toBeDefined();
    const total = numbers(String(totalLine));
    expect(total).toEqual([
      ROWS.length,
      live.reduce((sum, own) => sum + (own?.DONE ?? 0), 0),
      live.reduce((sum, own) => sum + (own?.PART ?? 0), 0),
      live.reduce((sum, own) => sum + (own?.O ?? 0), 0),
      live.reduce((sum, own) => sum + (own?.P ?? 0), 0),
      live.reduce((sum, own) => sum + (own?.C ?? 0), 0),
      live.reduce((sum, own) => sum + (own?.e2e ?? 0), 0),
      live.reduce((sum, own) => sum + (own?.unit ?? 0), 0),
    ]);

    // **The sentence that compares the two counting rules**, which named 175 / 161 while the tile counted 176 / 162.
    const flat = block.replace(/\s+/gu, ' ');
    const twoRule = /\((\d+) end-to-end, (\d+) unit; the stricter count is (\d+) and (\d+)\)/u.exec(
      flat,
    );
    expect(twoRule).not.toBeNull();
    const loose = count(ROWS);
    expect(Number(twoRule?.[1])).toBe(loose.e2e);
    expect(Number(twoRule?.[2])).toBe(loose.unit);
    expect(Number(twoRule?.[3])).toBe(live.reduce((sum, own) => sum + (own?.e2e ?? 0), 0));
    expect(Number(twoRule?.[4])).toBe(live.reduce((sum, own) => sum + (own?.unit ?? 0), 0));
    const spread = /differ by (\w+) on end-to-end and (\w+) on unit/u.exec(flat);
    expect(spread).not.toBeNull();
    const words: Record<string, number> = {
      zero: 0,
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
    };
    expect(words[String(spread?.[1])]).toBe(
      loose.e2e - live.reduce((sum, own) => sum + (own?.e2e ?? 0), 0),
    );
    expect(words[String(spread?.[2])]).toBe(
      loose.unit - live.reduce((sum, own) => sum + (own?.unit ?? 0), 0),
    );
    // **How many stories are complete**, which the sentence beside the table states and the rows decide: a story is
    // complete when none of its rows is `PART` or `NONE`.
    const complete = live.filter((own) => own.DONE === own.rows).length;
    const statedComplete = /(\w+) of the seven stories are complete/u.exec(flat);
    expect(statedComplete).not.toBeNull();
    expect(words[String(statedComplete?.[1])]).toBe(complete);
  });

  it('does not call a competitor-only row unproved when its proof ships', () => {
    // **A status may be PART because the number trails the competitor; it may not be PART because of a stale claim
    // that the E2E and the corpus do not exist.** Row 32 once said "no E2E, no competitor corpus" while all three
    // artefacts were in the tree. The rule binds the words to the files, so neither can drift alone.
    const row32 = ROWS.find((row) => String(row.id).trim() === '32');
    expect(row32).toBeDefined();
    const e2e = String(row32?.e2e ?? '');
    expect(e2e).toContain('dead-code-e2e');
    const e2eFile = join(ROOT, 'packages', 'mcp', 'src', '__tests__', 'dead-code-e2e.test.ts');
    expect(existsSync(e2eFile)).toBe(true);
    expect(readFileSync(e2eFile, 'utf8')).toContain('Story 10 as a user meets it');
    const status = String(row32?.status ?? '');
    expect(status).not.toMatch(/no E2E/i);
    expect(status).not.toMatch(/no competitor corpus/i);
    const corpusFile = join(ROOT, 'benchmarks', 'dead-code.json');
    expect(existsSync(corpusFile)).toBe(true);
    const corpus = JSON.parse(readFileSync(corpusFile, 'utf8'));
    expect(corpus.rows.length).toBeGreaterThanOrEqual(6);
    const workflowFile = join(ROOT, '.github', 'workflows', 'dead-code-quality.yml');
    expect(existsSync(workflowFile)).toBe(true);
    const workflow = readFileSync(workflowFile, 'utf8');
    expect(workflow).toContain('Dead Code Accuracy');
    expect(workflow).toContain('preactjs/preact');
    expect(workflow).toContain('JodaOrg/joda-time');
  });

  it('names in prose the count its own table holds', () => {
    // **The sentence beside the table is the last thing in this block typed by hand**, and it drifted by one the round a
    // row was added: the table said `O 38` and the prose said "37 capabilities no competitor in this register ships".
    // A reader quotes the sentence, not the cell.
    const stated = /(\d+) capabilities no competitor in this register ships/u.exec(MARKDOWN);
    expect(stated).not.toBeNull();
    const owned = ROWS.filter((row) =>
      String(row.who ?? '')
        .replace(/[*`]/gu, '')
        .trim()
        .startsWith('O'),
    ).length;
    expect(Number(stated?.[1])).toBe(owned);
  });

  it('counts what it rendered rather than restating a number from the prose', () => {
    const tally = count(ROWS);
    expect(tally.total).toBe(ROWS.length);
    expect(tally.DONE + tally.PART + tally.NONE).toBe(tally.total);
    expect(tally.O + tally.C + tally.P).toBe(tally.total);
    expect(tally.e2e).toBeLessThanOrEqual(tally.total);
    expect(html).toContain(`<b>${tally.total}</b><span>capabilities</span>`);
  });
});

describe('rendering is a function, and it refuses what it cannot read', () => {
  it('writes a page and reports what it wrote', () => {
    const target = join(scratch, 'page.html');
    const result = render(REGISTER, target);
    expect(result.rows).toBe(ROWS.length);
    expect(readFileSync(target, 'utf8')).toContain('<title>Capability register');
  });

  it('defaults to the committed register and the committed page', () => {
    // The two defaults are part of the contract: the CI step runs the command with no arguments and then asks git whether
    // the page it wrote differs from the page in the tree.
    const result = render();
    expect(result.rows).toBe(ROWS.length);
    expect(readFileSync(join(ROOT, 'docs', 'capability-register.html'), 'utf8')).toContain(
      '<title>Capability register',
    );
  });

  it('produces the same bytes twice, so a diff of two builds shows what changed in the register', () => {
    // **Deterministic on purpose**: no clock, no run id, no ordering that depends on a map.
    const first = join(scratch, 'a.html');
    const second = join(scratch, 'b.html');
    render(REGISTER, first);
    render(REGISTER, second);
    expect(readFileSync(first, 'utf8')).toBe(readFileSync(second, 'utf8'));
  });

  it('refuses a table it cannot parse instead of writing an empty page', () => {
    const broken = join(scratch, 'broken.md');
    writeFileSync(broken, '## A section\n\n| # | Capability |\n| - | - |\n');
    expect(() => render(broken, join(scratch, 'never.html'))).toThrow(/no register rows parsed/);
  });

  it('prints what it wrote when it succeeds', () => {
    const said: string[] = [];
    const status = main(
      [],
      (source?: string, target?: string) => {
        expect(source).toBeUndefined();
        expect(target).toBeUndefined();
        return { rows: 40, bytes: 1234 };
      },
      { log: (line: string) => said.push(line), error: () => undefined },
    );
    expect(status).toBe(0);
    expect(said[0]).toContain('(40 capabilities, 1234 bytes)');
  });

  it('falls back to the real renderer and the real console when it is given neither', () => {
    // The CI step runs the command with no arguments at all, so the default is the path that ships.
    const said: string[] = [];
    const status = main(['node', 'script'], undefined, {
      log: (line: string) => said.push(line),
      error: () => undefined,
    });
    expect(status).toBe(0);
    expect(said[0]).toContain(`${ROWS.length} capabilities`);
  });

  it('prints the reason and returns one when a renderer throws something that is not an Error', () => {
    // **The branch that only runs after a bug**: a thrown string used to reach the console as `[object Object]`.
    const said: string[] = [];
    const status = main(
      ['node', 'script', 'in.md', 'out.html'],
      () => {
        throw 'plain string';
      },
      { log: () => undefined, error: (line: string) => said.push(line) },
    );
    expect(status).toBe(1);
    expect(said).toEqual(['plain string']);
  });

  it('names the file it wrote, relative to the repository', () => {
    const said: string[] = [];
    main(
      ['node', 'script'],
      (source?: string) => {
        expect(source).toBeUndefined();
        return { rows: 1, bytes: 2 };
      },
      { log: (line: string) => said.push(line), error: () => undefined },
    );
    expect(said[0]).toContain('docs/capability-register.html');
  });

  it('exits non-zero and says why when the table is unreadable', () => {
    const broken = join(scratch, 'cli-broken.md');
    writeFileSync(broken, 'nothing here\n');
    const outcome = (() => {
      try {
        execFileSync(
          'node',
          [join(ROOT, 'scripts', 'capability-register.mjs'), broken, join(scratch, 'x.html')],
          {
            stdio: 'pipe',
          },
        );
        return 0;
      } catch (error) {
        return (error as { status?: number }).status ?? 1;
      }
    })();
    expect(outcome).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';

import {
  MAX_LESSON_SECTIONS,
  MIN_LESSON_SECTIONS,
  buildFileLesson,
  hashContent,
  isLessonStale,
  resolveFileLesson,
  withTourOrder,
} from '../learn/lesson.js';

const SOURCE = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n');

describe('file lessons', () => {
  it('anchors sections on symbol starts without overlaps and covers the whole file', () => {
    const lesson = buildFileLesson({ path: 'src/orders.ts', content: SOURCE }, [
      { name: 'charge', kind: 'Function', startLine: 9, endLine: 14 },
      { name: 'quote', kind: 'Function', startLine: 20, endLine: 25 },
    ]);
    expect(lesson.filePath).toBe('src/orders.ts');
    expect(lesson.contentHash).toBe(hashContent(SOURCE));
    expect(lesson.sections.length).toBeGreaterThanOrEqual(MIN_LESSON_SECTIONS);
    expect(lesson.sections.length).toBeLessThanOrEqual(MAX_LESSON_SECTIONS);
    expect(lesson.sections[0]).toEqual({
      title: 'Lines 1–8',
      lineRange: [1, 8],
      explanation: 'Lines 1–8 hold the code around the symbols in this file.',
    });
    expect(lesson.sections[1]?.title).toBe('`charge` — function');
    expect(lesson.sections[1]?.lineRange).toEqual([9, 19]);
    expect(lesson.sections[2]?.title).toBe('`quote` — function');
    expect(lesson.overview).toBe('`src/orders.ts` has 30 lines, 2 symbols and 3 sections.');
    for (let index = 0; index < lesson.sections.length; index++) {
      const section = lesson.sections[index]!;
      expect(section.lineRange[0]).toBeLessThanOrEqual(section.lineRange[1]);
      if (index > 0) {
        expect(section.lineRange[0]).toBe(lesson.sections[index - 1]!.lineRange[1] + 1);
      }
    }
    expect(lesson.sections[lesson.sections.length - 1]?.lineRange[1]).toBe(30);
  });

  it('rejects out-of-range and overlapping symbols and clamps an oversized end line', () => {
    const lesson = buildFileLesson({ path: 'a.ts', content: SOURCE }, [
      { name: 'zero', kind: 'Function', startLine: 0, endLine: 2 },
      { name: 'reversed', kind: 'Function', startLine: 9, endLine: 4 },
      { name: 'beyond', kind: 'Function', startLine: 40, endLine: 50 },
      { name: 'first', kind: 'Class', startLine: 1, endLine: 8 },
      { name: 'overlap', kind: 'Function', startLine: 5, endLine: 6 },
      { name: 'tie', kind: 'Function', startLine: 3, endLine: 4 },
      { name: 'clamp', kind: 'Class', startLine: 9, endLine: 99 },
      { name: 'outer', kind: 'Function', startLine: 10, endLine: 12 },
      { name: 'inner', kind: 'Function', startLine: 10, endLine: 10 },
      { name: 'zeta', kind: 'Function', startLine: 20, endLine: 20 },
      { name: 'alpha', kind: 'Function', startLine: 20, endLine: 20 },
    ]);
    const starts = lesson.sections.map((section) => section.lineRange[0]);
    expect(starts).toEqual([1, 9]);
    expect(lesson.overview).toContain('2 symbols and 2 sections');
    expect(lesson.sections[0]?.lineRange).toEqual([1, 8]);
    expect(lesson.sections[0]?.title).toBe('`first` — class');
    expect(lesson.sections[1]?.title).toBe('`clamp` — class');
    expect(lesson.sections[1]?.lineRange).toEqual([9, 30]);
  });

  it('keeps an enclosing symbol over the parameters and locals that start on the same line', () => {
    const lesson = buildFileLesson({ path: 'src/orders.ts', content: SOURCE }, [
      { name: 'createOrder', kind: 'Function', startLine: 3, endLine: 6 },
      { name: 'quantity', kind: 'Variable', startLine: 3, endLine: 3 },
      { name: 'total', kind: 'Variable', startLine: 4, endLine: 4 },
    ]);
    expect(lesson.sections.map((section) => section.title)).toEqual([
      'Lines 1–2',
      '`createOrder` — function',
    ]);
    expect(lesson.overview).toContain('1 symbols and 2 sections');
  });

  it('splits a multi-line file with no symbols into two sections and leaves a single-line file whole', () => {
    const plain = buildFileLesson({ path: 'plain.txt', content: 'one\ntwo\nthree\nfour' }, []);
    expect(plain.sections.map((section) => section.lineRange)).toEqual([
      [1, 2],
      [3, 4],
    ]);
    const single = buildFileLesson({ path: 'one.txt', content: 'only' }, []);
    expect(single.sections).toHaveLength(1);
    expect(single.sections[0]?.lineRange).toEqual([1, 1]);
  });

  it('caps sections at the maximum, honouring an explicit limit and clamping it', () => {
    const symbols = Array.from({ length: 15 }, (_, index) => ({
      name: `s${index + 1}`,
      kind: 'Function',
      startLine: index * 2 + 2,
      endLine: index * 2 + 2,
    }));
    const capped = buildFileLesson({ path: 'many.ts', content: SOURCE }, symbols);
    expect(capped.sections).toHaveLength(MAX_LESSON_SECTIONS);
    expect(capped.sections[0]?.lineRange[0]).toBe(1);
    expect(capped.sections[capped.sections.length - 1]?.lineRange[1]).toBe(30);
    const explicit = buildFileLesson({ path: 'many.ts', content: SOURCE }, symbols, {
      maxSections: 4,
    });
    expect(explicit.sections).toHaveLength(4);
    const low = buildFileLesson({ path: 'many.ts', content: SOURCE }, symbols, {
      maxSections: 1,
    });
    expect(low.sections).toHaveLength(MIN_LESSON_SECTIONS);
    const high = buildFileLesson({ path: 'many.ts', content: SOURCE }, symbols, {
      maxSections: 50,
    });
    expect(high.sections.length).toBeLessThanOrEqual(MAX_LESSON_SECTIONS);
  });

  it('expires a lesson when the file bytes move and hides its sections', () => {
    const lesson = buildFileLesson({ path: 'src/orders.ts', content: SOURCE }, [
      { name: 'createOrder', kind: 'Function', startLine: 1, endLine: 8 },
    ]);
    const fresh = resolveFileLesson(lesson, SOURCE);
    expect(fresh.stale).toBe(false);
    expect(fresh.note).toBeNull();
    expect(fresh.sections).toBe(lesson.sections);
    expect(isLessonStale(lesson, SOURCE)).toBe(false);
    const changed = `${SOURCE}\n// appended`;
    expect(isLessonStale(lesson, changed)).toBe(true);
    const stale = resolveFileLesson(lesson, changed);
    expect(stale).toEqual({
      stale: true,
      note: 'stale: this file moved',
      sections: [],
    });
  });

  it('attaches a tour order to one section and leaves the rest alone', () => {
    const lesson = buildFileLesson({ path: 'src/orders.ts', content: SOURCE }, [
      { name: 'createOrder', kind: 'Function', startLine: 1, endLine: 8 },
      { name: 'charge', kind: 'Function', startLine: 9, endLine: 14 },
    ]);
    const tagged = withTourOrder(lesson, 1, 3);
    expect(tagged.sections[1]?.tourOrder).toBe(3);
    expect(tagged.sections[0]?.tourOrder).toBeUndefined();
    expect(lesson.sections[1]?.tourOrder).toBeUndefined();
    expect(withTourOrder(lesson, 99, 3)).toBe(lesson);
  });
});

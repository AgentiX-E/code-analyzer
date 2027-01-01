// @code-analyzer/intelligence — citations are repository-relative when the file sits inside the indexed root
import { describe, expect, it } from 'vitest';

import { relativizePath } from '../learn/paths.js';

describe('relativizePath', () => {
  it('turns an absolute path inside the root into a forward-slash relative path', () => {
    expect(relativizePath('/repo', '/repo/src/orders.ts')).toBe('src/orders.ts');
  });

  it('keeps null, relative paths, paths outside the root and the root itself unchanged', () => {
    expect(relativizePath('/repo', null)).toBeNull();
    expect(relativizePath('/repo', 'src/orders.ts')).toBe('src/orders.ts');
    expect(relativizePath('/repo', '/other/src/orders.ts')).toBe('/other/src/orders.ts');
    expect(relativizePath('/repo', '/repo')).toBe('/repo');
  });
});

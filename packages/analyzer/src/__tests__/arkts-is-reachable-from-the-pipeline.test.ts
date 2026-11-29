// Red-first contract for the ArkTS wiring gap (#16).
//
// `ArkTSProvider` exists and parses real HarmonyOS pages, and its unit tests pass — but the product cannot reach it.
// `.ets` is absent from `EXTENSION_LANGUAGE_MAP`, so `getLanguageFromFilename('Index.ets')` answers null and the scan
// phase's `if (!language) continue` drops the file before any provider is asked. And even a caller that passed the
// string `arkts` by hand would get null from `getOrLoadProvider`, because the loader map has no such key. A provider
// nobody can load is the same as no provider: priority language 14 on the brief stays honest only if the pipeline can
// actually index an ArkUI page. This file locks all three links of that chain.

import { getLanguageFromFilename, SUPPORTED_LANGUAGES } from '@code-analyzer/shared';
import { describe, expect, it } from 'vitest';

import { getOrLoadProvider, providerLoaders } from '../pipeline/phase-helpers.js';

describe('ArkTS is reachable from the pipeline, not just from a unit test', () => {
  it('names arkts in the SupportedLanguage union', () => {
    expect(SUPPORTED_LANGUAGES).toContain('arkts');
  });

  it('detects .ets (including a declaration file) as arkts', () => {
    expect(getLanguageFromFilename('entry/src/main/ets/pages/Index.ets')).toBe('arkts');
    expect(getLanguageFromFilename('types/bridge.d.ets')).toBe('arkts');
  });

  it('loads the real ArkTSProvider through the product loader map', async () => {
    const loader = providerLoaders['arkts'];
    expect(loader).toBeDefined();
    const provider = await loader!();
    expect(provider.language).toBe('arkts');
    expect(provider.extensions).toContain('.ets');
  });

  it('getOrLoadProvider resolves arkts and caches it', async () => {
    const first = await getOrLoadProvider('arkts');
    const second = await getOrLoadProvider('arkts');
    expect(first).not.toBeNull();
    expect(second).toBe(first);
  });
});

/**
 * **A question whose answer lives in a file's body is ranked by that body, and the file's name is part of the document**
 * (R-347, capability #23: an issue becomes ranked files, then an answer in the body).
 *
 * The unit suite drives `rankByFileBody` on a tiny three-file checkout: the body arm finds the file whose name the
 * issue never uses, a filename matches when the issue names the file, an unreadable file stays in the answer space
 * without being ranked, an empty query ranks nothing, and `limit` cuts the list rather than the denominator.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { rankByFileBody } from '../../packages/intelligence/src/search/file-body.js';

const ANSWER = 'pkg/net/transport.py';
const DECOY = 'src/http.py';
const NAMED = 'pkg/retry.py';

const FILES = [ANSWER, DECOY, NAMED];

describe('a question whose answer is in the file body is ranked by it', () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'body-unit-'));
    const write = (path: string, text: string): void => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    write(
      ANSWER,
      'import socket\n# The connection pool leaks because the release callback never returns the socket.\ndef acquire(host):\n    return socket.create_connection((host, 80))\n',
    );
    write(
      DECOY,
      'import requests\n# Send the HTTP request and return the response status.\ndef fetch(url):\n    return requests.get(url)\n',
    );
    write(NAMED, 'def later():\n    return 1\n');
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('ranks the file whose body carries the issue above a decoy that shares its vocabulary', () => {
    const ranking = rankByFileBody({
      checkout: root,
      files: FILES,
      query: 'the connection pool leaks because the release callback never returns the socket',
      limit: 3,
    });
    expect(ranking.documents).toBe(3);
    expect(ranking.unreadableFiles).toBe(0);
    expect(ranking.ranked[0]).toBe(ANSWER);
    expect(ranking.ranked).not.toContain(DECOY);
  });

  it('treats the path as part of the document', () => {
    const ranking = rankByFileBody({
      checkout: root,
      files: FILES,
      query: 'retry',
      limit: 3,
    });
    expect(ranking.ranked[0]).toBe(NAMED);
  });

  it('ranks nothing for an empty question or an empty answer space', () => {
    expect(rankByFileBody({ checkout: root, files: FILES, query: '   ', limit: 3 })).toMatchObject({
      ranked: [],
      documents: 3,
      unreadableFiles: 0,
      bytesRead: 0,
    });
    expect(rankByFileBody({ checkout: root, files: [], query: 'socket', limit: 3 })).toMatchObject({
      ranked: [],
      documents: 0,
      unreadableFiles: 0,
      bytesRead: 0,
    });
  });

  it('keeps an unreadable file in the answer space and out of the ranking', () => {
    const missing = 'pkg/missing.py';
    const ranking = rankByFileBody({
      checkout: root,
      files: [...FILES, missing],
      query: 'the connection pool leaks because the release callback never returns the socket',
      limit: 10,
    });
    expect(ranking.documents).toBe(4);
    expect(ranking.unreadableFiles).toBe(1);
    expect(ranking.ranked).not.toContain(missing);
    expect(ranking.bytesRead).toBeGreaterThan(0);
  });

  it('cuts the ranked list to the limit without changing the denominator', () => {
    const ranking = rankByFileBody({
      checkout: root,
      files: FILES,
      query: 'connection pool socket retry',
      limit: 1,
    });
    expect(ranking.ranked).toHaveLength(1);
    expect(ranking.documents).toBe(3);
  });
});

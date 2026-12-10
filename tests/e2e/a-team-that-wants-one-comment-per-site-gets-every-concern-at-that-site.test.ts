// @code-analyzer — End-to-end: a team that wants one comment per location gets every concern at that location
//
// **The user story, in one sentence**: *three of my reviewers flag the same line for three different reasons; I want one
// comment that tells me all three, not three comments that spend three slots of my review budget.*
//
// **Why this cannot be a unit test.** `fold-same-site.test.ts` holds the fold's text and `a-folded-comment-carries-
// every-concern-at-the-site.test.ts` holds it inside the engine with hand-built findings. What only breaks in the join
// is the sequence a real run performs: **five lanes answer over the wire, the parser gives every finding a file and a
// range, the merge decides which of them are one site and how many that site may keep, and only then does the fold
// decide how many comments that site costs.** Each of those four steps can be right on its own and disagree - this
// repository has already shipped a figure assembled from three places that were each individually correct.
//
// **And the control is in the same file.** The same five answers, the same cap, the knob flipped: three comments
// instead of one, and **the same five model calls**. A fold that read fewer answers, or made more, would be a second
// device wearing this one's name.

import { createServer } from 'node:http';

import { describe, expect, it } from 'vitest';

import { CostLedger, DeepSeekProvider, LLMReviewEngine } from '@code-analyzer/intelligence';

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GitDiff } from '@code-analyzer/shared';

/** The change under review: one range, three lanes with three things to say about it. */
const DIFF: GitDiff = {
  filePath: '/src/session.ts',
  oldHash: 'aaa111',
  newHash: 'bbb222',
  ranges: [{ oldStart: 10, oldEnd: 14, newStart: 10, newEnd: 18, changeType: 'modified' }],
  changeType: 'modified',
};

/**
 * **One answer per lane, all at 12–14, each with its own reason.**
 *
 * The texts are deliberately worded apart: the merge collapses two findings whose content words mostly agree, and a
 * fixture where three lanes said nearly the same sentence would test that rule instead of the fold's.
 */
const ANSWERS: ReadonlyArray<{ marker: string; title: string; description: string }> = [
  {
    marker: 'OWASP Top 10',
    title: 'The session token is written to the log',
    description: 'Line 13 logs the whole request object, and the cookie header travels with it.',
  },
  {
    marker: 'performance engineer',
    title: 'The session lookup rescans every row',
    description:
      'The expiry sweep walks the full table once per request instead of once per sweep.',
  },
  {
    marker: 'code quality reviewer',
    title: 'The expiry branch is duplicated',
    description:
      'The same three-line cleanup appears in the request path and in the timer callback.',
  },
  {
    marker: 'test engineer',
    title: 'No test covers an expired session',
    description: 'Nothing in the suite exercises a token that expires between issue and use.',
  },
  {
    marker: 'software architect',
    title: 'The session store reaches past its layer',
    description: 'The handler imports the store directly rather than going through the service.',
  },
];

/**
 * A server that answers like the provider's chat endpoint, one canned finding per lane.
 *
 * **The lane is read out of the prompt** rather than off a request counter: the engine may run lanes in any order and
 * may run them in parallel, and a fixture that assumed an order would pass here and fail the day the wave planner
 * changed.
 */
function startProvider(): Promise<{ server: Server; url: string; requests: () => number }> {
  let requests = 0;
  return new Promise((resolve) => {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        requests += 1;
        const answer = ANSWERS.find((candidate) => body.includes(candidate.marker));
        if (answer === undefined) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'the prompt named no lane this fixture knows' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'deepseek-chat',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    findings: [
                      {
                        startLine: 12,
                        endLine: 14,
                        severity: 'high',
                        category: 'correctness',
                        title: answer.title,
                        description: answer.description,
                        suggestion: null,
                      },
                    ],
                  }),
                },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: 2_000,
              completion_tokens: 150,
              total_tokens: 2_150,
              prompt_cache_hit_tokens: 1_500,
              prompt_cache_miss_tokens: 500,
            },
          }),
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}`, requests: () => requests });
    });
  });
}

/** Builds an engine whose only differences between the two cases below are the two knobs. */
function engineFor(url: string, foldSameSite: boolean): LLMReviewEngine {
  const provider = new DeepSeekProvider({
    baseUrl: url,
    timeout: 2_000,
    maxRetries: 0,
    ledger: new CostLedger(),
  });
  return new LLMReviewEngine(provider, { parallel: false, sameSiteConcerns: 3, foldSameSite });
}

describe('a team that wants one comment per location', () => {
  it('gets one comment naming all three concerns, and the run says it folded two', async () => {
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const { server, url, requests } = await startProvider();
    try {
      const engine = engineFor(url, true);
      const results = await engine.reviewDiff(DIFF);
      const comments = results.flatMap((result) => result.findings);

      // **One comment, where the cap alone would have posted three.** This is the user story's whole claim.
      expect(comments).toHaveLength(1);
      const [comment] = comments;
      expect(comment?.foldedConcerns).toBe(3);

      // The text is what a judge and a developer both read, so it is asserted rather than the count alone.
      expect(comment?.title).toBe(
        'The session token is written to the log (+2 more at this location)',
      );
      expect(comment?.description).toContain('This location carries 3 distinct concerns:');
      // **The three the cap kept, in the order the merge kept them**: every finding here is `high`, so the tie is
      // broken by lane order — security, architecture, performance on the engine's default lane list.
      expect(comment?.description).toContain(ANSWERS[0]?.title ?? '');
      expect(comment?.description).toContain(ANSWERS[4]?.title ?? '');
      expect(comment?.description).toContain(ANSWERS[1]?.title ?? '');
      // **A concern the cap dropped is not resurrected by the fold**: the two lanes beyond the cap answered and were
      // not kept, and their sentences must not appear in a comment that never paid for them.
      expect(comment?.description).not.toContain(ANSWERS[2]?.title);
      expect(comment?.description).not.toContain(ANSWERS[3]?.title);

      // The artifact's three figures, which is how a run says *what* it folded rather than that it folded.
      expect(engine.lastDeduplication?.folded).toEqual({ sites: 1, concerns: 3, removed: 2 });
      expect(engine.lastDeduplication?.emitted).toBe(1);
      expect(engine.lastDeduplication?.sameSiteConcerns).toBe(3);

      // **Five lanes were asked and five answered**: folding is a change of comment boundaries, not of supply.
      expect(requests()).toBe(5);
      expect(engine.costSummary().calls).toBe(5);
    } finally {
      server.close();
      delete process.env['DEEPSEEK_API_KEY'];
    }
  });

  it('gets the same five answers as three comments when the knob is off, at the same price', async () => {
    process.env['DEEPSEEK_API_KEY'] = 'test-key';
    const { server, url, requests } = await startProvider();
    try {
      const engine = engineFor(url, false);
      const results = await engine.reviewDiff(DIFF);
      const comments = results.flatMap((result) => result.findings);

      expect(comments).toHaveLength(3);
      // **No field at all, not a field that says one.** A run with the knob off carries findings exactly as they were
      // parsed; the artifact reads an absent `foldedConcerns` as 1, so the absence is the honest encoding of "no fold
      // ran here" and a present `1` would be a claim this run never made.
      expect(comments.map((comment) => comment.foldedConcerns)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      // **The default lane order, which is what the merge's tie-break reads**: security, architecture, performance
      // survive the cap of three; maintainability and testing answered and were dropped beyond it.
      expect(comments.map((comment) => comment.title)).toEqual([
        ANSWERS[0]?.title,
        ANSWERS[4]?.title,
        ANSWERS[1]?.title,
      ]);

      // Nothing was folded, and the artifact says zero rather than saying nothing.
      expect(engine.lastDeduplication?.folded).toEqual({ sites: 0, concerns: 0, removed: 0 });
      expect(engine.lastDeduplication?.emitted).toBe(3);

      // **The same five calls as the folded run.** The knob moved comment boundaries and nothing else, which is the
      // property that lets a difference between the two runs be attributed to the fold.
      expect(requests()).toBe(5);
      expect(engine.costSummary().calls).toBe(5);
    } finally {
      server.close();
      delete process.env['DEEPSEEK_API_KEY'];
    }
  });
});

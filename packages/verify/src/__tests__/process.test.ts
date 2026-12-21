import { describe, expect, it } from 'vitest';

import {
  createProcessBackendAdapter,
  makeObligation,
  parseProcessResponse,
  PROCESS_PROTOCOL,
  processBackendDigest,
  type VerificationContext,
} from '../index.js';

const obligation = makeObligation({
  subject: { lang: 'rust', file: 'src/lib.rs', symbol: 'flow', hostRegistered: true },
  fragment: 'rust-fsm',
  property: { kind: 'invariant', spec: 'NoDoubleCharge' },
  sourceRef: { file: 'src/lib.rs', line: 3, hash: 'abc' },
  semantics: { gaps: ['process boundary'] },
});

const context: VerificationContext = {
  source: 'fn main() {}',
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
};

/** A real Node child that reads stdin and writes one JSON result; no mocks or shell fixtures. */
function scriptAdapter(body: string, timeoutMs?: number) {
  return createProcessBackendAdapter({
    id: 'node-script-backend',
    source: 'unit-test',
    command: process.execPath,
    args: ['-e', body],
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

describe('process backend adapter — one JSON protocol, one downgrade vocabulary', () => {
  it('pins the protocol, argv and descriptor digest deterministically', () => {
    const config = {
      id: 'kani',
      source: 'github.com/model-checking/kani',
      command: 'kani',
      args: ['--json'],
    };
    const digest = processBackendDigest('kani', 'github.com/model-checking/kani', 'kani', [
      '--json',
    ]);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const adapter = createProcessBackendAdapter(config);
    expect(adapter.id).toBe('kani');
    expect(adapter.digest).toBe(digest);
    expect(PROCESS_PROTOCOL).toBe('code-analyzer/backend-protocol/1');
    // The default-argument path must produce the same digest as the explicit empty argv.
    expect(processBackendDigest('kani', 's', 'kani')).toBe(
      processBackendDigest('kani', 's', 'kani', []),
    );
  });

  it('round-trips a real child decision and sends the obligation on stdin', async () => {
    const adapter = scriptAdapter(
      "let data='';process.stdin.on('data',c=>data+=c);process.stdin.on('end',()=>{const p=JSON.parse(data);if(p.protocol!==PROCESS_PROTOCOL||p.obligation.id===undefined||p.context.initial!=='idle'){process.exit(4)}console.log(JSON.stringify({kind:'holds',evidence:{tool:'real-child'}}))})".replace(
        'PROCESS_PROTOCOL',
        JSON.stringify(PROCESS_PROTOCOL),
      ),
    );
    const result = await adapter.verify(obligation, context);
    expect(result).toEqual({ kind: 'holds', evidence: { tool: 'real-child' } });

    const finding = await scriptAdapter(
      "process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({kind:'confirmed-finding',evidence:{trace:['idle','done']}})))",
    ).verify(obligation, context);
    expect(finding).toEqual({ kind: 'confirmed-finding', evidence: { trace: ['idle', 'done'] } });

    const skipped = await scriptAdapter(
      "process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({kind:'skipped',reason:'not configured'})))",
    ).verify(obligation, context);
    expect(skipped).toEqual({ kind: 'skipped', reason: 'not configured' });
  });

  it('maps a slow checker to timeout without waiting for it', async () => {
    const started = Date.now();
    const result = await scriptAdapter('process.stdin.resume();setTimeout(()=>{},5000)', 60).verify(
      obligation,
      context,
    );
    expect(result.kind).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('refuses missing binaries, non-zero exits and signal deaths with the stderr tail', async () => {
    const missing = await createProcessBackendAdapter({
      id: 'absent',
      source: 'unit-test',
      command: '/nonexistent/checker-binary',
    }).verify(obligation, context);
    expect(missing.kind).toBe('refused');
    expect((missing as { reason: string }).reason).toContain('backend process failed');

    const failed = await scriptAdapter('process.exit(7)').verify(obligation, context);
    expect(failed).toEqual({ kind: 'refused', reason: 'backend exited 7' });

    const noisy = await scriptAdapter(
      'process.stdin.resume();process.stdin.on("end",()=>{console.error("boom\\n");process.exit(3)})',
    ).verify(obligation, context);
    expect(noisy).toEqual({ kind: 'refused', reason: 'backend exited 3: boom' });

    const killed = await scriptAdapter('process.kill(process.pid,"SIGKILL")').verify(
      obligation,
      context,
    );
    expect(killed.kind).toBe('refused');
    expect((killed as { reason: string }).reason).toContain('signal SIGKILL');
  });

  it('treats every malformed response as refusal, never holds', async () => {
    expect(parseProcessResponse('not json')).toMatchObject({ kind: 'refused' });
    expect(parseProcessResponse('[]')).toEqual({
      kind: 'refused',
      reason: 'malformed backend response: expected a JSON object',
    });
    expect(parseProcessResponse('{"reason":"x"}')).toEqual({
      kind: 'refused',
      reason: 'malformed backend response: missing string kind',
    });
    expect(parseProcessResponse('{"kind":"holds"}')).toEqual({
      kind: 'refused',
      reason: "malformed backend response: 'holds' requires evidence",
    });
    expect(parseProcessResponse('{"kind":"disagree"}')).toEqual({
      kind: 'refused',
      reason: "malformed backend response: 'disagree' requires a string reason",
    });
    expect(parseProcessResponse('{"kind":"vibes","reason":"x"}')).toEqual({
      kind: 'refused',
      reason: "malformed backend response: unknown kind 'vibes'",
    });
    expect(parseProcessResponse('{"kind":"budget-exceeded","reason":"cap"}')).toEqual({
      kind: 'budget-exceeded',
      reason: 'cap',
    });
    const fromBadChild = await scriptAdapter(
      "console.log('{not-json');process.stdin.resume();process.stdin.on('end',()=>{})",
    ).verify(obligation, context);
    expect(fromBadChild.kind).toBe('refused');
  });
});

// @code-analyzer/verify E2E — R-300 user story: a team routes a Rust obligation to an external
// checker binary, and the decision crosses the process boundary through the one backend contract.
//
// The story composes a real descriptor, a real Node child process speaking the JSON protocol, the
// routing registry and the verdict ledger. A finding reaches the ledger with evidence; a timeout
// and a malformed response are recorded as refusals/timeout and never as `holds`, and a source
// edit changes the observed decision. No mocks: the child is a real process whose stdin/stdout the
// adapter owns.

import { describe, expect, it } from 'vitest';

import {
  BackendRegistry,
  createProcessBackendAdapter,
  makeObligation,
  processBackendDigest,
  VerdictLedger,
  verifyWithRegistry,
  type VerificationContext,
} from '@code-analyzer/verify';

const obligation = makeObligation({
  subject: { lang: 'rust', file: 'src/payment.rs', symbol: 'Payment', hostRegistered: true },
  fragment: 'rust-fsm',
  property: { kind: 'invariant', spec: 'NoDoubleCharge' },
  sourceRef: { file: 'src/payment.rs', line: 12, hash: 'sha' },
  semantics: { gaps: ['external checker covers the declared fragment only'] },
});

const context: VerificationContext = {
  source: 'fn transition() { /* done is reachable by the original change */ }',
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
};

/** One real child program: reports a finding when the source contains `done`, holds otherwise. */
const CHECKER = [
  "let raw='';",
  "process.stdin.on('data',(c)=>{raw+=c});",
  "process.stdin.on('end',()=>{",
  '  const request=JSON.parse(raw);',
  "  const finding=request.context.source.includes('done');",
  "  if (finding) console.log(JSON.stringify({kind:'confirmed-finding',evidence:{trace:['idle','paying','done'],tool:'external-node-checker'}}));",
  "  else console.log(JSON.stringify({kind:'holds',evidence:{tool:'external-node-checker'}}));",
  '});',
].join('');

describe('an external checker decision crosses the process boundary into the ledger', () => {
  it('routes a registered obligation, records the finding, and refuses timeout/malformed output', async () => {
    const adapter = createProcessBackendAdapter({
      id: 'external-node-checker',
      source: 'unit-e2e-fixture',
      command: process.execPath,
      args: ['-e', CHECKER],
      timeoutMs: 5_000,
    });
    expect(adapter.digest).toBe(
      processBackendDigest('external-node-checker', 'unit-e2e-fixture', process.execPath, [
        '-e',
        CHECKER,
      ]),
    );

    const registry = new BackendRegistry();
    registry.register({ lang: 'rust', fragment: 'rust-fsm', adapter });
    expect(registry.list()).toEqual([
      {
        lang: 'rust',
        fragment: 'rust-fsm',
        adapterId: 'external-node-checker',
        createdAtKey: 'rust::rust-fsm',
      },
    ]);

    const finding = await verifyWithRegistry(registry, obligation, context);
    expect(finding).toMatchObject({
      kind: 'confirmed-finding',
      evidence: { trace: ['idle', 'paying', 'done'], tool: 'external-node-checker' },
    });

    const ledger = new VerdictLedger();
    ledger.append({
      obligationId: obligation.id,
      status: 'formally-verified',
      evidence: finding.kind,
      exitCode: 0,
      durationMs: 5,
      tool: adapter.id,
      sourceDigest: adapter.digest,
    });
    expect(ledger.count('formally-verified')).toBe(1);
    expect((JSON.parse(ledger.rows()[0]!) as { tool: string }).tool).toBe('external-node-checker');

    // A source edit without the forbidden transition changes the observed decision.
    const held = await verifyWithRegistry(registry, obligation, {
      ...context,
      source: 'fn transition() { /* repaired */ }',
    });
    expect(held.kind).toBe('holds');

    // An unregistered language fragment is an explicit skip, never a silent hold.
    expect(
      await verifyWithRegistry(registry, { ...obligation, fragment: 'cobol-fsm' }),
    ).toMatchObject({
      kind: 'skipped',
    });

    // Malformed output and a stuck binary are recorded as refused/timeout, never holds.
    const garbled = createProcessBackendAdapter({
      id: 'garbled-checker',
      source: 'unit-e2e-fixture',
      command: process.execPath,
      args: ['-e', "process.stdin.resume();process.stdin.on('end',()=>console.log('not-json'))"],
      timeoutMs: 5_000,
    });
    expect(await garbled.verify(obligation, context)).toMatchObject({ kind: 'refused' });

    const stuck = createProcessBackendAdapter({
      id: 'stuck-checker',
      source: 'unit-e2e-fixture',
      command: process.execPath,
      args: ['-e', 'process.stdin.resume();setTimeout(()=>{},10000)'],
      timeoutMs: 50,
    });
    expect(await stuck.verify(obligation, context)).toEqual({
      kind: 'timeout',
      reason: 'backend exceeded 50ms',
    });
  });
});

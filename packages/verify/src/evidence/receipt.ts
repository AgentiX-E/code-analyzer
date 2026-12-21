// @code-analyzer/verify — a receipt pins one verdict to the backend, source bytes and evidence that
// produced it. Any field mutation changes the digest, so a "proven" claim can be replayed rather than
// trusted because a document says so.

import { createHash } from 'node:crypto';

import type { BackendDescriptor } from '../vir/registry.js';

export interface ReceiptInput {
  readonly obligationId: string;
  readonly verdict: string;
  readonly sourceSha: string;
  readonly backend: BackendDescriptor;
  readonly evidence: unknown;
  readonly tcbSigner?: string;
}

export interface VerificationReceipt {
  readonly schema: 'code-analyzer/verify-receipt/1';
  readonly obligationId: string;
  readonly verdict: string;
  readonly sourceSha: string;
  readonly backendId: string;
  readonly backendDigest: string;
  readonly evidenceDigest: string;
  readonly tcbSigner: string;
  readonly receiptDigest: string;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function digestOfReceipt(input: Omit<VerificationReceipt, 'receiptDigest'>): string {
  return sha256(
    [
      input.obligationId,
      input.verdict,
      input.sourceSha,
      input.backendId,
      input.backendDigest,
      input.evidenceDigest,
      input.tcbSigner,
    ].join('|'),
  );
}

/** Build a deterministic receipt over the verdict, source and evidence. */
export function buildReceipt(input: ReceiptInput): VerificationReceipt {
  const base: Omit<VerificationReceipt, 'receiptDigest'> = {
    schema: 'code-analyzer/verify-receipt/1',
    obligationId: input.obligationId,
    verdict: input.verdict,
    sourceSha: input.sourceSha,
    backendId: input.backend.id,
    backendDigest: input.backend.digest,
    evidenceDigest: sha256(JSON.stringify(input.evidence)),
    tcbSigner: input.tcbSigner ?? 'unassigned',
  };
  return { ...base, receiptDigest: digestOfReceipt(base) };
}

/** Recompute the digest; false means at least one field was edited after issuance. */
export function verifyReceipt(receipt: VerificationReceipt): boolean {
  const { receiptDigest, ...base } = receipt;
  return digestOfReceipt(base) === receiptDigest;
}

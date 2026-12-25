// **A webhook is verified before it is believed, and one delivery is answered once.**
//
// The end-to-end case `webhook-e2e` posts a signed delivery at the HTTP surface and asserts the answer arrives inside
// ten seconds. The unit half is the guard the surface delegates to: an HMAC-SHA256 signature computed over the exact
// raw body is the only thing that lets a handler run, a tampered body is refused before any handler is called, and a
// delivery id that has already been processed is acknowledged without running the handler a second time.

import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  GitHubWebhookHandler,
  parseWebhookEvent,
} from '../../packages/server/src/webhook/webhook-handler.js';

import type { WebhookEvent } from '../../packages/server/src/webhook/webhook-handler.js';

const SECRET = 'test-webhook-secret';
const BODY = JSON.stringify({ action: 'opened', number: 7 });

function signed(body: string, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(body, 'utf-8').digest('hex')}`;
}

describe('the signature is the boundary', () => {
  const handler = new GitHubWebhookHandler({ secret: SECRET });

  it('accepts the HMAC of the raw body and refuses a tampered body, another secret or a missing header', () => {
    expect(handler.verifySignature(signed(BODY), BODY)).toBe(true);
    expect(handler.verifySignature(signed(BODY), `${BODY} `)).toBe(false);
    expect(handler.verifySignature(signed(BODY, 'another-secret'), BODY)).toBe(false);
    expect(handler.verifySignature('', BODY)).toBe(false);
    expect(handler.verifySignature('sha1=abcdef', BODY)).toBe(false);
    expect(handler.verifySignature('sha256=not-hex', BODY)).toBe(false);
  });

  it('refuses a delivery with a bad signature before any handler runs', async () => {
    const seen: WebhookEvent[] = [];
    const configured = new GitHubWebhookHandler({ secret: SECRET });
    configured.on('pull_request', {
      handle: (event) => {
        seen.push(event);
        return Promise.resolve();
      },
    });
    const result = await configured.process('pull_request', 'delivery-1', 'sha256=00', BODY);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Invalid webhook signature');
    expect(seen).toHaveLength(0);
    expect(configured.cacheSize).toBe(0);
  });
});

describe('one delivery is answered once', () => {
  it('dispatches the parsed event on the first delivery and acknowledges a repeat without calling again', async () => {
    const seen: WebhookEvent[] = [];
    const handler = new GitHubWebhookHandler({ secret: SECRET, allowedEvents: ['pull_request'] });
    handler.on('pull_request', {
      handle: (event) => {
        seen.push(event);
        return Promise.resolve();
      },
    });
    const first = await handler.process('pull_request', 'delivery-1', signed(BODY), BODY);
    expect(first).toMatchObject({
      deliveryId: 'delivery-1',
      eventType: 'pull_request',
      success: true,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.payload).toEqual({ action: 'opened', number: 7 });

    const repeat = await handler.process('pull_request', 'delivery-1', signed(BODY), BODY);
    expect(repeat.success).toBe(true);
    expect(seen).toHaveLength(1);
    expect(handler.cacheSize).toBe(1);
  });

  it('names the refusal for an event type outside the allowed list and for a missing event type', async () => {
    const handler = new GitHubWebhookHandler({ secret: SECRET, allowedEvents: ['pull_request'] });
    const notAllowed = await handler.process('push', 'delivery-2', signed(BODY), BODY);
    expect(notAllowed.success).toBe(false);
    expect(notAllowed.error).toContain('is not in the allowed list');

    const missing = await handler.process('', 'delivery-3', signed(BODY), BODY);
    expect(missing.success).toBe(false);
    expect(missing.error).toBe('Missing event type header');

    const unparseable = await handler.process('pull_request', 'delivery-4', signed('{'), '{');
    expect(unparseable.success).toBe(false);
    expect(unparseable.error).toBe('Invalid JSON payload');
  });

  it('reports a handler that throws without losing the delivery, and clears its cache on request', async () => {
    const handler = new GitHubWebhookHandler({ secret: SECRET });
    handler.on('pull_request', {
      handle: () => Promise.reject(new Error('boom')),
    });
    const result = await handler.process('pull_request', 'delivery-5', signed(BODY), BODY);
    expect(result.success).toBe(false);
    expect(handler.cacheSize).toBe(1);
    handler.clearCache();
    expect(handler.cacheSize).toBe(0);
  });
});

describe('the headers are read before anything else', () => {
  it('parses the three GitHub headers and answers null without an event type', () => {
    const headers = {
      'x-github-event': 'pull_request',
      'x-github-delivery': 'delivery-9',
      'x-hub-signature-256': 'sha256=abc',
    };
    expect(parseWebhookEvent(headers, BODY)).toEqual({
      eventType: 'pull_request',
      deliveryId: 'delivery-9',
      signature: 'sha256=abc',
    });
    expect(parseWebhookEvent({ 'x-github-delivery': 'delivery-9' }, BODY)).toBeNull();
    expect(parseWebhookEvent({ 'X-GitHub-Event': ['issues'] }, BODY)).toEqual({
      eventType: 'issues',
      deliveryId: 'unknown',
      signature: '',
    });
  });
});

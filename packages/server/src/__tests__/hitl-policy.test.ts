// @code-analyzer/server — HITL authorization policy tests
//
// The policy is exercised against the real core RBACEngine and the real auth config types; no role
// table is stubbed.

import { describe, expect, it } from 'vitest';

import { HitlPolicy, HITL_ACTION_PERMISSIONS } from '../hitl/policy.js';
import { HITL_ERRORS, HitlError } from '../hitl/types.js';
import { isAcceptedApiKey, principalForKey, resolveAuthPrincipal } from '../middleware/auth.js';

import type { HitlAction } from '../hitl/policy.js';
import type { AuthConfig, AuthPrincipal } from '../server-config.js';

function principal(id: string, roles: string[], apiKey = `key-${id}`): AuthPrincipal {
  return { apiKey, id, roles };
}

function authWith(principals: AuthPrincipal[], extra: Partial<AuthConfig> = {}): AuthConfig {
  return { enabled: true, apiKeys: [], principals, ...extra };
}

function expectHitlError(fn: () => void, code: string): HitlError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HitlError);
    const hitlError = error as HitlError;
    expect(hitlError.code).toBe(code);
    return hitlError;
  }
  throw new Error(`expected HitlError ${code}`);
}

describe('HITL_ACTION_PERMISSIONS', () => {
  it('maps every action to one HITL permission', () => {
    expect(HITL_ACTION_PERMISSIONS).toEqual({
      read: 'hitl:read',
      create: 'hitl:create',
      answer: 'hitl:answer',
      cancel: 'hitl:cancel',
      annotate: 'hitl:annotate',
    });
  });
});

describe('HitlPolicy with auth disabled', () => {
  const policy = new HitlPolicy({ enabled: false, apiKeys: [] });

  it('allows every action without a principal', () => {
    expect(policy.enabled).toBe(false);
    for (const action of Object.keys(HITL_ACTION_PERMISSIONS) as HitlAction[]) {
      expect(() => policy.authorize(null, action)).not.toThrow();
    }
  });

  it('returns a shallow copy of the body without binding an actor', () => {
    const body = { answerId: 'a1', by: 'human:someone' };
    const bound = policy.bindActor(null, body, 'by');
    expect(bound).toEqual(body);
    expect(bound).not.toBe(body);
    expect(policy.bindActor(null, 'not-an-object', 'author')).toEqual({});
    expect(policy.bindActor(null, ['list'], 'by')).toEqual({});
    expect(policy.bindActor(null, null, 'by')).toEqual({});
  });
});

describe('HitlPolicy permission matrix', () => {
  const viewers = principal('viewer-1', ['viewer']);
  const developers = principal('dev-1', ['developer']);
  const ciBots = principal('ci-1', ['ci-bot']);
  const reviewers = principal('rev-1', ['reviewer']);
  const admins = principal('admin-1', ['admin']);
  const unknown = principal('ghost-1', ['not-a-defined-role']);
  const policy = new HitlPolicy(
    authWith([viewers, developers, ciBots, reviewers, admins, unknown]),
  );

  const allowed: Record<string, HitlAction[]> = {
    'viewer-1': ['read'],
    'dev-1': ['read', 'create', 'annotate'],
    'ci-1': ['read', 'create', 'annotate'],
    'rev-1': ['read', 'create', 'answer', 'cancel', 'annotate'],
    'admin-1': ['read', 'create', 'answer', 'cancel', 'annotate'],
  };
  const principals = {
    'viewer-1': viewers,
    'dev-1': developers,
    'ci-1': ciBots,
    'rev-1': reviewers,
    'admin-1': admins,
    'ghost-1': unknown,
  };
  const actions: HitlAction[] = ['read', 'create', 'answer', 'cancel', 'annotate'];

  for (const [id, actor] of Object.entries(principals)) {
    it(`enforces least privilege for ${id}`, () => {
      for (const action of actions) {
        if ((allowed[id] ?? []).includes(action)) {
          expect(() => policy.authorize(actor, action)).not.toThrow();
        } else {
          const error = expectHitlError(
            () => policy.authorize(actor, action),
            HITL_ERRORS.FORBIDDEN,
          );
          expect(error.details).toEqual({
            action,
            permission: HITL_ACTION_PERMISSIONS[action],
            principal: id,
          });
        }
      }
    });
  }

  it('denies a request without a principal when auth is enabled', () => {
    const error = expectHitlError(() => policy.authorize(null, 'read'), HITL_ERRORS.FORBIDDEN);
    expect(error.details).toEqual({
      action: 'read',
      permission: 'hitl:read',
      principal: null,
    });
  });

  it('honours a custom defaultPrincipal for bare keys', () => {
    const readOnly = new HitlPolicy({
      enabled: true,
      apiKeys: ['bare-key'],
      defaultPrincipal: { id: 'service', roles: ['viewer'] },
    });
    expect(() =>
      readOnly.authorize(principal('service', ['viewer'], 'bare-key'), 'read'),
    ).not.toThrow();
    expectHitlError(
      () => readOnly.authorize(principal('service', ['viewer'], 'bare-key'), 'answer'),
      HITL_ERRORS.FORBIDDEN,
    );
  });

  it('grants a bare key the default admin identity', () => {
    const legacy = new HitlPolicy({ enabled: true, apiKeys: ['bare-key'] });
    const actor = principal('api-key', ['admin'], 'bare-key');
    for (const action of actions) {
      expect(() => legacy.authorize(actor, action)).not.toThrow();
    }
  });

  it('supports principals holding several roles', () => {
    const hybrid = principal('hybrid-1', ['viewer', 'developer']);
    const multi = new HitlPolicy(authWith([hybrid]));
    expect(() => multi.authorize(hybrid, 'read')).not.toThrow();
    expect(() => multi.authorize(hybrid, 'annotate')).not.toThrow();
    expectHitlError(() => multi.authorize(hybrid, 'answer'), HITL_ERRORS.FORBIDDEN);
  });
});

describe('HitlPolicy identity binding', () => {
  const reviewer = principal('rev-1', ['reviewer']);
  const policy = new HitlPolicy(authWith([reviewer]));

  it('fills an absent acting field with the authenticated principal', () => {
    const bound = policy.bindActor(reviewer, { answerId: 'a1', verdict: 'approve' }, 'by');
    expect(bound).toEqual({ answerId: 'a1', verdict: 'approve', by: 'rev-1' });
    expect(policy.bindActor(reviewer, { path: 'a.ts' }, 'author')).toEqual({
      path: 'a.ts',
      author: 'rev-1',
    });
  });

  it('accepts a claimed identity that matches the principal', () => {
    expect(policy.bindActor(reviewer, { answerId: 'a1', by: 'rev-1' }, 'by')).toEqual({
      answerId: 'a1',
      by: 'rev-1',
    });
  });

  it('refuses an impersonated identity with E_HITL_IDENTITY_MISMATCH', () => {
    const error = expectHitlError(
      () => policy.bindActor(reviewer, { by: 'someone-else' }, 'by'),
      HITL_ERRORS.IDENTITY_MISMATCH,
    );
    expect(error.details).toEqual({
      field: 'by',
      principal: 'rev-1',
      claimed: 'someone-else',
    });
    const annotator = expectHitlError(
      () => policy.bindActor(reviewer, { author: 'another-agent' }, 'author'),
      HITL_ERRORS.IDENTITY_MISMATCH,
    );
    expect(annotator.details).toEqual({
      field: 'author',
      principal: 'rev-1',
      claimed: 'another-agent',
    });
  });

  it('treats a null claimed identity as a mismatch rather than filling it', () => {
    expectHitlError(
      () => policy.bindActor(reviewer, { by: null }, 'by'),
      HITL_ERRORS.IDENTITY_MISMATCH,
    );
  });

  it('turns non-object bodies into an empty record before binding', () => {
    expect(policy.bindActor(reviewer, ['by'], 'by')).toEqual({ by: 'rev-1' });
  });

  it('fails closed when auth is enabled without a principal', () => {
    const error = expectHitlError(
      () => policy.bindActor(null, { by: 'rev-1' }, 'by'),
      HITL_ERRORS.FORBIDDEN,
    );
    expect(error.details).toEqual({ field: 'by' });
  });
});

describe('auth principal resolution', () => {
  const config: AuthConfig = {
    enabled: true,
    apiKeys: ['bare-key'],
    principals: [
      { apiKey: 'reviewer-key', id: 'human:reviewer', roles: ['reviewer'] },
      { apiKey: 'ci-key', id: 'ci:lint', roles: ['ci-bot'] },
    ],
  };

  it('accepts bare keys and principal keys, rejecting unknown keys', () => {
    expect(isAcceptedApiKey(config, 'bare-key')).toBe(true);
    expect(isAcceptedApiKey(config, 'reviewer-key')).toBe(true);
    expect(isAcceptedApiKey(config, 'unknown')).toBe(false);
  });

  it('resolves a principal key to a copied identity', () => {
    const resolved = resolveAuthPrincipal(config, 'reviewer-key');
    expect(resolved).toEqual({
      apiKey: 'reviewer-key',
      id: 'human:reviewer',
      roles: ['reviewer'],
    });
    resolved!.roles.push('admin');
    expect(resolveAuthPrincipal(config, 'reviewer-key')!.roles).toEqual(['reviewer']);
    expect(resolveAuthPrincipal(config, 'bare-key')).toBeNull();
  });

  it('falls back to the default identity for bare keys', () => {
    expect(principalForKey(config, 'bare-key')).toEqual({ id: 'api-key', roles: ['admin'] });
    expect(principalForKey(config, 'reviewer-key')).toEqual({
      id: 'human:reviewer',
      roles: ['reviewer'],
    });
    const narrowed: AuthConfig = {
      ...config,
      defaultPrincipal: { id: 'service', roles: ['viewer'] },
    };
    expect(principalForKey(narrowed, 'bare-key')).toEqual({ id: 'service', roles: ['viewer'] });
  });
});

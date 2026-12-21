// @code-analyzer/server — HITL authorization policy
//
// Every HITL action maps to one RBAC permission evaluated by the core `RBACEngine`, and every
// identity-bearing body (`by` on answers and cancels, `author` on external annotations) is bound
// to the authenticated principal. With auth disabled the policy is a no-op so local and trusted
// deployments keep the open behaviour they had.

import { RBACEngine } from '@code-analyzer/core';

import { HITL_ERRORS, HitlError } from './types.js';
import { defaultPrincipalOf } from '../middleware/auth.js';

import type { AuthConfig, AuthIdentity, AuthPrincipal } from '../server-config.js';
import type { Permission } from '@code-analyzer/core';

export type HitlAction = 'read' | 'create' | 'answer' | 'cancel' | 'annotate';

/** The permission each HITL action requires. */
export const HITL_ACTION_PERMISSIONS: Record<HitlAction, Permission> = {
  read: 'hitl:read',
  create: 'hitl:create',
  answer: 'hitl:answer',
  cancel: 'hitl:cancel',
  annotate: 'hitl:annotate',
};

/**
 * Route-level policy for the HITL surface.
 *
 * The policy evaluates permissions with the product's real `RBACEngine` (default roles: viewer read
 * only; developer and ci-bot read + annotate; reviewer read + answer + cancel + annotate; admin
 * everything through `admin:*`). Roles are assigned once in the constructor from the configured
 * principals and the default identity, so checking a request never mutates the engine.
 */
export class HitlPolicy {
  readonly enabled: boolean;
  private readonly engine: RBACEngine;

  constructor(auth: AuthConfig) {
    this.enabled = auth.enabled;
    this.engine = RBACEngine.createDefault();
    const identities: AuthIdentity[] = [
      ...(auth.principals ?? []).map(({ id, roles }) => ({ id, roles })),
      defaultPrincipalOf(auth),
    ];
    for (const identity of identities) {
      for (const role of identity.roles) this.engine.assignRole(identity.id, role);
    }
  }

  /** Check that a principal may perform an action; throws `E_HITL_FORBIDDEN` otherwise. */
  authorize(principal: AuthPrincipal | null, action: HitlAction): void {
    if (!this.enabled) return;
    const permission = HITL_ACTION_PERMISSIONS[action];
    const id = principal?.id ?? null;
    if (id !== null && this.engine.hasPermission(id, permission)) return;
    throw new HitlError(HITL_ERRORS.FORBIDDEN, `HITL ${action} requires ${permission}`, {
      action,
      permission,
      principal: id,
    });
  }

  /**
   * Bind an identity field on a request body to the authenticated principal.
   *
   * Returns a shallow copy with the field set: the principal id fills an absent field and must
   * equal a present one. A different claimed identity fails with `E_HITL_IDENTITY_MISMATCH`
   * before the hub sees the body, so a refused impersonation stores nothing.
   */
  bindActor(
    principal: AuthPrincipal | null,
    body: unknown,
    field: 'by' | 'author' | 'requestedBy',
  ): Record<string, unknown> {
    const record: Record<string, unknown> =
      body !== null && typeof body === 'object' && !Array.isArray(body)
        ? { ...(body as Record<string, unknown>) }
        : {};
    if (!this.enabled) return record;
    if (principal === null) {
      throw new HitlError(HITL_ERRORS.FORBIDDEN, 'request has no authenticated principal', {
        field,
      });
    }
    const claimed = record[field];
    if (claimed === undefined) {
      record[field] = principal.id;
      return record;
    }
    if (claimed !== principal.id) {
      throw new HitlError(
        HITL_ERRORS.IDENTITY_MISMATCH,
        `${field} ${JSON.stringify(claimed)} does not match the authenticated principal ${principal.id}`,
        { field, principal: principal.id, claimed },
      );
    }
    return record;
  }
}

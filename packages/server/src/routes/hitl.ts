// @code-analyzer/server — HITL routes
//
// The five lifecycle shapes (list, get, SSE events, answer, cancel) plus two companions used by the
// embeddable review surface: GET the revision snapshot and POST an external annotation. REST and the
// AG-UI event stream are two views of one durable task object; neither carries state of its own.

import { statusForHitlCode } from '../hitl/hub.js';
import { HitlPolicy } from '../hitl/policy.js';
import { HITL_ERRORS, HitlError } from '../hitl/types.js';

import type { HitlExternalAnnotationInput } from '../hitl/review.js';
import type { HitlService } from '../hitl/service.js';
import type { HitlEvent, HitlKind, HitlStatus } from '../hitl/types.js';
import type { ServerConfig } from '../server-config.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

function sendHitlError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof HitlError) {
    return reply.status(statusForHitlCode(error.code)).send({
      code: error.code,
      message: error.message,
      details: error.details,
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  return reply.status(500).send({ code: 'E_HITL_INTERNAL', message });
}

function writeHitlEvent(res: { write: (chunk: string) => boolean }, event: HitlEvent): void {
  res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

function parseLastEventId(request: FastifyRequest): number {
  const query = request.query as Record<string, unknown>;
  const header = request.headers['last-event-id'];
  const raw =
    (typeof header === 'string' ? header : undefined) ??
    (typeof query['lastEventId'] === 'string' ? query['lastEventId'] : undefined);
  const parsed = Number(raw ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function taskIdOf(request: FastifyRequest): string {
  return (request.params as { taskId: string }).taskId;
}

/**
 * Register the HITL routes under `${config.apiPrefix}/hitl`.
 *
 * When `config.auth.enabled` is true every route requires the matching RBAC permission
 * (`hitl:read`, `hitl:answer`, `hitl:cancel`, `hitl:annotate`) and binds `by` / `author` to the
 * authenticated principal. With auth disabled the policy is a no-op.
 */
export function registerHitlRoutes(
  app: FastifyInstance,
  config: ServerConfig,
  service: HitlService,
  policy: HitlPolicy = new HitlPolicy(config.auth),
): void {
  const prefix = `${config.apiPrefix}/hitl`;

  app.get(`${prefix}/tasks`, async (request, reply) => {
    try {
      policy.authorize(request.authPrincipal, 'read');
      const query = request.query as Record<string, unknown>;
      const status = typeof query['status'] === 'string' ? (query['status'] as HitlStatus) : null;
      const kind = typeof query['kind'] === 'string' ? (query['kind'] as HitlKind) : null;
      return reply.status(200).send({ tasks: service.hub.list({ status, kind }) });
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });

  app.get(`${prefix}/tasks/:taskId`, async (request, reply) => {
    try {
      policy.authorize(request.authPrincipal, 'read');
      return reply.status(200).send({ task: service.hub.get(taskIdOf(request)) });
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });

  app.get(`${prefix}/tasks/:taskId/events`, async (request, reply) => {
    try {
      policy.authorize(request.authPrincipal, 'read');
      const taskId = taskIdOf(request);
      const task = service.hub.get(taskId);
      const after = parseLastEventId(request);
      const events = service.hub.eventsOf(taskId, { after });
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      for (const event of events) writeHitlEvent(reply.raw, event);
      if (task.status !== 'open') {
        reply.raw.end();
        return reply;
      }
      let closed = false;
      const finish = (): void => {
        closed = true;
        reply.raw.end();
      };
      const unsubscribe = service.hub.subscribe(taskId, (event) => {
        writeHitlEvent(reply.raw, event);
        if (event.type === 'RUN_FINISHED') {
          unsubscribe();
          finish();
        }
      });
      request.raw.on('close', () => {
        if (closed) return;
        closed = true;
        unsubscribe();
      });
      return reply;
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });

  app.post(`${prefix}/tasks/:taskId/answers`, async (request, reply) => {
    try {
      const principal = request.authPrincipal;
      policy.authorize(principal, 'answer');
      const body = policy.bindActor(principal, request.body, 'by');
      const result = await service.hub.answer(taskIdOf(request), body);
      return reply.status(result.duplicate ? 200 : 201).send(result);
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });

  app.post(`${prefix}/tasks/:taskId/cancel`, async (request, reply) => {
    try {
      const principal = request.authPrincipal;
      policy.authorize(principal, 'cancel');
      const body = policy.bindActor(principal, request.body, 'by');
      const task = service.hub.cancel(taskIdOf(request), body);
      return reply.status(200).send({ task });
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });

  app.get(`${prefix}/tasks/:taskId/review`, async (request, reply) => {
    try {
      policy.authorize(request.authPrincipal, 'read');
      return reply.status(200).send({ review: service.reviews.reviewForTask(taskIdOf(request)) });
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });

  app.post(`${prefix}/tasks/:taskId/annotations`, async (request, reply) => {
    try {
      const principal = request.authPrincipal;
      policy.authorize(principal, 'annotate');
      const body = policy.bindActor(principal, request.body, 'author');
      const annotation = service.reviews.addExternalAnnotation(
        taskIdOf(request),
        body as unknown as HitlExternalAnnotationInput,
      );
      return reply.status(201).send({ annotation });
    } catch (error) {
      return sendHitlError(reply, error);
    }
  });
}

export { HITL_ERRORS, HitlError };

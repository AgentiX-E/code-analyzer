// @code-analyzer/server — HITL routes
//
// The task-creation route (agents and CI open review tasks), the five lifecycle shapes (list, get, SSE
// events, answer, cancel) plus the review companions: GET the revision snapshot, POST an external
// annotation and GET the deterministic regeneration request. REST and the AG-UI event stream are two
// views of one durable task object; neither carries state of its own.

import { statusForHitlCode } from '../hitl/hub.js';
import { HitlPolicy } from '../hitl/policy.js';
import { HITL_ERRORS, HitlError } from '../hitl/types.js';

import type { HitlExternalAnnotationInput } from '../hitl/review.js';
import type { HitlService } from '../hitl/service.js';
import type {
  HitlDecisionSchema,
  HitlEvent,
  HitlKind,
  HitlReviewFileInput,
  HitlStatus,
  HitlTaskOpenInput,
} from '../hitl/types.js';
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(message: string, details: Record<string, unknown> = {}): never {
  throw new HitlError(HITL_ERRORS.ANSWER_INVALID, message, details);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalid(`${field} must be a non-empty string`, { field });
  }
  return value;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  return requireString(value, field);
}

function optionalObject(value: unknown, field: string): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainRecord(value)) invalid(`${field} must be an object`, { field });
  return value;
}

function optionalPositiveInteger(value: unknown, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    invalid(`${field} must be a positive integer`, { field });
  }
  return value;
}

function parseReviewFiles(value: unknown): HitlReviewFileInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    invalid('files must be a non-empty array', { field: 'files' });
  }
  return value.map((entry, index) => {
    if (!isPlainRecord(entry)) invalid(`files[${index}] must be an object`, { index });
    const path = requireString(entry['path'], `files[${index}].path`);
    const before = entry['before'];
    if (before !== undefined && before !== null && typeof before !== 'string') {
      invalid(`files[${index}].before must be a string or null`, { index });
    }
    const after = entry['after'];
    if (after !== undefined && after !== null && typeof after !== 'string') {
      invalid(`files[${index}].after must be a string or null`, { index });
    }
    const role = entry['role'];
    if (role !== undefined && typeof role !== 'string') {
      invalid(`files[${index}].role must be a string`, { index });
    }
    return {
      path,
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
      ...(role === undefined ? {} : { role }),
    };
  });
}

function parseDecisionSchema(value: unknown): Partial<HitlDecisionSchema> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainRecord(value))
    invalid('decisionSchema must be an object', { field: 'decisionSchema' });
  const schema: Partial<HitlDecisionSchema> = {};
  const keys = [
    'allowed',
    'reasonRequiredFor',
    'annotationsRequiredFor',
    'approvalVerdicts',
  ] as const;
  for (const key of keys) {
    const raw = value[key];
    if (raw === undefined) continue;
    if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string')) {
      invalid(`decisionSchema.${key} must be an array of strings`, {
        field: `decisionSchema.${key}`,
      });
    }
    schema[key] = raw as string[];
  }
  return schema;
}

/** Validate and normalize the body of `POST /hitl/tasks`. */
function parseOpenTaskBody(
  body: Record<string, unknown>,
  requestedBy: string | null,
): {
  task: HitlTaskOpenInput;
  files: HitlReviewFileInput[];
  changeSetId: string | undefined;
  previousRevision: number | undefined;
} {
  const title = requireString(body['title'], 'title');
  const id = optionalString(body['id'], 'id');
  const kindRaw = body['kind'];
  const kind = kindRaw === undefined ? 'artifact-review' : requireString(kindRaw, 'kind');
  const revision = optionalPositiveInteger(body['revision'], 'revision');
  const subjectDigestRaw = body['subjectDigest'];
  if (
    subjectDigestRaw !== undefined &&
    subjectDigestRaw !== null &&
    typeof subjectDigestRaw !== 'string'
  ) {
    invalid('subjectDigest must be a string or null', { field: 'subjectDigest' });
  }
  const binding = optionalObject(body['binding'], 'binding');
  const prompt = optionalObject(body['prompt'], 'prompt');
  const assignment = optionalObject(body['assignment'], 'assignment');
  const decisionSchema = parseDecisionSchema(body['decisionSchema']);
  const files = parseReviewFiles(body['files']);
  const changeSetId = optionalString(body['changeSetId'], 'changeSetId');
  const previousRevision = optionalPositiveInteger(body['previousRevision'], 'previousRevision');
  if (previousRevision !== undefined && changeSetId === undefined) {
    invalid('previousRevision requires changeSetId', { field: 'previousRevision' });
  }
  return {
    task: {
      ...(id === undefined ? {} : { id }),
      kind: kind as HitlKind,
      title,
      ...(revision === undefined ? {} : { revision }),
      ...(subjectDigestRaw === undefined ? {} : { subjectDigest: subjectDigestRaw }),
      ...(binding === undefined ? {} : { binding }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(assignment === undefined ? {} : { assignment }),
      ...(decisionSchema === undefined ? {} : { decisionSchema }),
      requestedBy,
    },
    files,
    changeSetId,
    previousRevision,
  };
}

/**
 * Register the HITL routes under `${config.apiPrefix}/hitl`.
 *
 * When `config.auth.enabled` is true every route requires the matching RBAC permission
 * (`hitl:read`, `hitl:create`, `hitl:answer`, `hitl:cancel`, `hitl:annotate`) and binds
 * `by` / `author` / `requestedBy` to the authenticated principal. With auth disabled the policy is a
 * no-op.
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

  app.post(`${prefix}/tasks`, async (request, reply) => {
    try {
      const principal = request.authPrincipal;
      policy.authorize(principal, 'create');
      if (!isPlainRecord(request.body)) invalid('request body must be an object');
      const bound = policy.bindActor(principal, request.body, 'requestedBy');
      const claimed = bound['requestedBy'];
      if (claimed !== undefined && claimed !== null && typeof claimed !== 'string') {
        invalid('requestedBy must be a string', { field: 'requestedBy' });
      }
      const requestedByRaw = typeof claimed === 'string' ? claimed : null;
      if (requestedByRaw !== null && requestedByRaw.trim().length === 0) {
        invalid('requestedBy must be a non-empty string', { field: 'requestedBy' });
      }
      const input = parseOpenTaskBody(request.body, requestedByRaw);
      const opened = service.openReviewTask({
        task: input.task,
        ...(input.changeSetId === undefined
          ? {}
          : { changeSet: { id: input.changeSetId, annotations: [] } }),
        files: input.files,
        ...(input.previousRevision === undefined
          ? {}
          : { previousRevision: input.previousRevision }),
      });
      return reply.status(201).send(opened);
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

  app.get(`${prefix}/tasks/:taskId/regeneration`, async (request, reply) => {
    try {
      policy.authorize(request.authPrincipal, 'read');
      return reply
        .status(200)
        .send({ request: service.reviews.regenerationRequest(taskIdOf(request)) });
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

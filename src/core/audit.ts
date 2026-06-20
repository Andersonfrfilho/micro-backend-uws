import { getRequestContext, getRequestId } from './request-context';
import { producer } from '@providers/queue/rabbitmq';
import { logger } from './logger';

/**
 * NestJS equivalent: @Injectable({ scope: Scope.REQUEST }) AuditService
 *
 * In NestJS with Scope.REQUEST:
 *   - AuditService has a private `entries: AuditEntry[]` array
 *   - Services call this.auditService.record(...) throughout the request
 *   - An interceptor calls this.auditService.flush() after the response
 *   - Re-instantiated on every request, so entries[] starts empty each time
 *   - Every service that injects AuditService also becomes Scope.REQUEST (viral)
 *
 * Here (uWS + request-cache):
 *   - Entries accumulated in requestContext.cache ('audit:entries')
 *   - No re-instantiation, no viral scoping
 *   - Router wrapper calls flushAudit() after handler completes
 *   - Batched send to RabbitMQ = fewer network round trips than per-action sends
 */

export type AuditAction =
  | 'USER_CREATED'
  | 'USER_UPDATED'
  | 'USER_DELETED'
  | 'NOTIFICATION_CREATED'
  | 'NOTIFICATION_READ'
  | 'LOGIN'
  | 'LOGOUT'
  | 'PASSWORD_CHANGED';

export interface AuditEntry {
  action: AuditAction;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}

const AUDIT_KEY = 'audit:entries';

export function recordAudit(entry: AuditEntry): void {
  const ctx = getRequestContext();
  if (!ctx) return;

  const entries = (ctx.cache.get(AUDIT_KEY) as AuditEntry[]) ?? [];
  entries.push({
    ...entry,
    metadata: {
      ...entry.metadata,
      requestId: ctx.requestId,
      userId: ctx.userId,
      timestamp: new Date().toISOString(),
      path: ctx.path,
      method: ctx.method,
    },
  });
  ctx.cache.set(AUDIT_KEY, entries);
}

export function getAuditEntries(): AuditEntry[] {
  return (getRequestContext()?.cache.get(AUDIT_KEY) as AuditEntry[]) ?? [];
}

/**
 * Flush all accumulated audit entries to RabbitMQ in a single batch.
 * Called by the Router wrapper after the handler completes — same as
 * the NestJS ResponseInterceptor pattern.
 */
export async function flushAudit(): Promise<void> {
  const entries = getAuditEntries();
  if (entries.length === 0) return;

  try {
    await producer.sendBatch(
      'audit.events',
      entries.map((entry) => ({
        body: entry,
        metadata: {
          correlationId: `audit-${getRequestId()}-${Date.now()}`,
          source: 'audit-service',
        },
      })),
      { exchange: 'audit' },
    );

    logger.debug({
      message: `Flushed ${entries.length} audit entries`,
      context: 'Audit',
      meta: { count: entries.length },
    });
  } catch (err) {
    logger.error({
      message: 'Failed to flush audit entries',
      context: 'Audit',
      meta: { error: String(err), count: entries.length },
    });
  }
}

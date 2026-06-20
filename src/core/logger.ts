import pino from 'pino';
import { env } from '@config/env';
import { getRequestContext } from './request-context';

export interface LogPayload {
  message: string;
  context: string;
  meta?: Record<string, unknown>;
}

const transport =
  env.NODE_ENV !== 'production'
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
          ignore: 'pid,hostname',
        },
      }
    : undefined;

const pinoLogger = pino(
  {
    level: env.LOG_LEVEL,
    base: { service: env.PROJECT_NAME, env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
  },
  transport ? pino.transport(transport) : undefined,
);

/**
 * Reads requestId from AsyncLocalStorage automatically — equivalent to
 * @adatechnology/logger behavior in the NestJS template. Every log call
 * anywhere in the codebase (service, repository, provider) gets requestId
 * injected without explicit passing.
 */
function buildFields(payload: LogPayload): Record<string, unknown> {
  const ctx = getRequestContext();
  return {
    context: payload.context,
    ...(ctx?.requestId && { requestId: ctx.requestId }),
    ...(ctx?.method && { method: ctx.method }),
    ...(ctx?.url && { url: ctx.url }),
    ...payload.meta,
  };
}

export const logger = {
  info(payload: LogPayload) {
    pinoLogger.info(buildFields(payload), payload.message);
  },
  error(payload: LogPayload) {
    pinoLogger.error(buildFields(payload), payload.message);
  },
  warn(payload: LogPayload) {
    pinoLogger.warn(buildFields(payload), payload.message);
  },
  debug(payload: LogPayload) {
    pinoLogger.debug(buildFields(payload), payload.message);
  },
  fatal(payload: LogPayload) {
    pinoLogger.fatal(buildFields(payload), payload.message);
  },
};

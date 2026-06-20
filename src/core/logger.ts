import pino from 'pino';
import { env } from '@config/env';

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

export const logger = {
  info(payload: LogPayload) {
    pinoLogger.info({ context: payload.context, ...payload.meta }, payload.message);
  },
  error(payload: LogPayload) {
    pinoLogger.error({ context: payload.context, ...payload.meta }, payload.message);
  },
  warn(payload: LogPayload) {
    pinoLogger.warn({ context: payload.context, ...payload.meta }, payload.message);
  },
  debug(payload: LogPayload) {
    pinoLogger.debug({ context: payload.context, ...payload.meta }, payload.message);
  },
  fatal(payload: LogPayload) {
    pinoLogger.fatal({ context: payload.context, ...payload.meta }, payload.message);
  },
};

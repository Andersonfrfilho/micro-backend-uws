export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'RATE_LIMIT_EXCEEDED'
  | 'INTERNAL_SERVER_ERROR'
  | 'METHOD_NOT_IMPLEMENTED'
  | 'BAD_REQUEST'
  | 'USER_NOT_FOUND'
  | 'USER_ALREADY_EXISTS'
  | 'NOTIFICATION_NOT_FOUND'
  | 'CONFIG_ERROR'
  | 'SERVICE_UNAVAILABLE';

const STATUS_MAP: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 422,
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  RATE_LIMIT_EXCEEDED: 429,
  INTERNAL_SERVER_ERROR: 500,
  METHOD_NOT_IMPLEMENTED: 501,
  BAD_REQUEST: 400,
  USER_NOT_FOUND: 404,
  USER_ALREADY_EXISTS: 409,
  NOTIFICATION_NOT_FOUND: 404,
  CONFIG_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details?: unknown;
  public readonly timestamp: string;
  public requestId?: string;  // populated from AsyncLocalStorage in sendError()

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = STATUS_MAP[code] ?? 500;
    this.details = details;
    this.timestamp = new Date().toISOString();
  }

  toJSON() {
    return {
      statusCode: this.statusCode,
      code: this.code,
      message: this.message,
      timestamp: this.timestamp,
      ...(this.requestId !== undefined && { requestId: this.requestId }),
      ...(this.details !== undefined && { details: this.details }),
    };
  }
}

export const Errors = {
  validation: (message: string, details?: unknown) =>
    new AppError('VALIDATION_ERROR', message, details),
  notFound: (resource: string) => new AppError('NOT_FOUND', `${resource} not found`),
  unauthorized: (message = 'Unauthorized') => new AppError('UNAUTHORIZED', message),
  forbidden: (message = 'Forbidden') => new AppError('FORBIDDEN', message),
  conflict: (message: string) => new AppError('CONFLICT', message),
  rateLimit: (retryAfter: number) =>
    new AppError('RATE_LIMIT_EXCEEDED', `Too many requests. Retry after ${retryAfter}s`),
  internal: (message = 'Internal server error') =>
    new AppError('INTERNAL_SERVER_ERROR', message),
  badRequest: (message: string) => new AppError('BAD_REQUEST', message),
  userNotFound: () => new AppError('USER_NOT_FOUND', 'User not found'),
  userAlreadyExists: () => new AppError('USER_ALREADY_EXISTS', 'User already exists'),
  notificationNotFound: () =>
    new AppError('NOTIFICATION_NOT_FOUND', 'Notification not found'),
  serviceUnavailable: (name: string) =>
    new AppError('SERVICE_UNAVAILABLE', `${name} is temporarily unavailable — try again later`),
};

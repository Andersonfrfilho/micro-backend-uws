import { describe, expect, it } from 'bun:test';
import { AppError, Errors } from './app-error';

describe('AppError', () => {
  it('creates error with correct status code', () => {
    const err = new AppError('NOT_FOUND', 'Resource not found');
    expect(err.statusCode).toBe(404);
    expect(err.code).toBe('NOT_FOUND');
    expect(err.message).toBe('Resource not found');
  });

  it('toJSON serializes correctly', () => {
    const err = new AppError('VALIDATION_ERROR', 'Invalid input', [{ field: 'email' }]);
    const json = err.toJSON();
    expect(json.statusCode).toBe(422);
    expect(json.details).toEqual([{ field: 'email' }]);
  });
});

describe('Errors factory', () => {
  it('creates user not found error', () => {
    const err = Errors.userNotFound();
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(404);
    expect(err.code).toBe('USER_NOT_FOUND');
  });

  it('creates rate limit error with retry after', () => {
    const err = Errors.rateLimit(30);
    expect(err.statusCode).toBe(429);
    expect(err.message).toContain('30');
  });

  it('creates conflict error', () => {
    const err = Errors.conflict('CPF already registered');
    expect(err.statusCode).toBe(409);
  });
});

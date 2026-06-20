import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { HttpRequest, HttpResponse } from 'uWebSockets.js';
import { env } from '@config/env';
import { withRequestCache, setInRequestCache } from '@core/request-cache';
import { setUserId } from '@core/request-context';
import { Errors } from '@core/errors/app-error';
import { logger } from '@core/logger';

const JWKS_URI = new URL(
  `${env.KEYCLOAK_BASE_URL}/realms/${env.KEYCLOAK_REALM}/protocol/openid-connect/certs`,
);

// Process-level cache: JWKS keys are fetched once and rotated automatically
// This is a GLOBAL cache (not request-scoped) — intentional, keys are shared
const JWKS = createRemoteJWKSet(JWKS_URI, { cooldownDuration: 30_000 });

export interface TokenClaims extends JWTPayload {
  sub: string;
  preferred_username?: string;
  email?: string;
  realm_access?: { roles: string[] };
  resource_access?: Record<string, { roles: string[] }>;
}

/**
 * Decode + verify JWT from Authorization header.
 *
 * Uses request-scoped cache (withRequestCache) so the token is
 * decoded ONCE per request even if called from:
 *   - auth middleware (to populate userId in context)
 *   - service layer (to get email/roles)
 *   - audit log (to record who performed the action)
 *   - RabbitMQ event publisher (to attach actor to event)
 *
 * Without this cache: 4 jwtVerify() calls = 4x crypto overhead per request.
 * With this cache:    1 jwtVerify() + 3x Map.get() — zero crypto overhead.
 */
export async function verifyToken(token: string): Promise<TokenClaims> {
  return withRequestCache(`jwt:${token.slice(-8)}`, async () => {
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: `${env.KEYCLOAK_BASE_URL}/realms/${env.KEYCLOAK_REALM}`,
      audience: env.KEYCLOAK_CLIENT_ID,
    });
    return payload as TokenClaims;
  });
}

export function extractBearerToken(req: HttpRequest): string | null {
  const auth = req.getHeader('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

/**
 * Auth middleware factory.
 * Wrap a route handler to require authentication.
 *
 * Usage in router:
 *   router.get('/protected', requireAuth(async (res, req, claims) => {
 *     sendJson(res, 200, { userId: claims.sub });
 *   }));
 */
type AuthHandler = (
  res: HttpResponse,
  req: HttpRequest,
  claims: TokenClaims,
) => void | Promise<void>;

export function requireAuth(handler: AuthHandler) {
  return async (res: HttpResponse, req: HttpRequest) => {
    const token = extractBearerToken(req);
    if (!token) throw Errors.unauthorized('Missing Authorization header');

    const claims = await verifyToken(token);

    // Populate userId into request context — available in all logs automatically
    setUserId(claims.sub);

    // Cache the claims for downstream use without re-decoding
    setInRequestCache('jwt:claims', claims);

    logger.debug({
      message: 'Token verified',
      context: 'AuthMiddleware',
      meta: { sub: claims.sub },
    });

    await handler(res, req, claims);
  };
}

/**
 * Get already-decoded claims from the request cache.
 * Call this from services/repositories after requireAuth ran.
 */
export function getCachedClaims(): TokenClaims | undefined {
  const { getFromRequestCache } = require('@core/request-cache');
  return getFromRequestCache<TokenClaims>('jwt:claims');
}

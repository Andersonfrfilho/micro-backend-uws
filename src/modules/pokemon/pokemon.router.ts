import type { TemplatedApp, HttpRequest, HttpResponse } from 'uWebSockets.js';
import { Router } from '@core/router';
import { sendJson } from '@core/http/response';
import { getQueryParams } from '@core/http/request';
import { cache } from '@providers/cache/redis';
import { logger } from '@core/logger';
import { trackExternalCall } from '@core/request-cache';
import { createCircuitBreaker } from '@core/circuit-breaker';
import { Errors } from '@core/errors/app-error';

const POKEAPI_BASE = 'https://pokeapi.co/api/v2';

const pokeApiBreaker = createCircuitBreaker({
  name: 'pokeapi',
  failureThreshold: 5,
  successThreshold: 2,
  timeoutMs: 30_000,
});

async function fetchPokemon(url: string, cacheTtl = 60_000): Promise<unknown> {
  const cacheKey = `pokemon:${url}`;

  const cached = await cache.get(cacheKey).catch(() => null);
  if (cached) return cached;

  trackExternalCall();

  const data = await pokeApiBreaker.execute(async () => {
    const res = await fetch(`${POKEAPI_BASE}${url}`, {
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`PokeAPI ${res.status}: ${url}`);
    return res.json();
  }).catch((err: Error) => {
    if ((err as any).circuitOpen) {
      throw Errors.serviceUnavailable('PokeAPI');
    }
    throw err;
  });

  await cache.set(cacheKey, data, Math.floor(cacheTtl / 1000)).catch(() => null);
  return data;
}

export function registerPokemonRoutes(app: TemplatedApp): void {
  const router = new Router(app, '/pokemon');

  router.get('', async (res, req) => {
    const logCtx = 'PokemonRouter.list';
    const { limit = '20', offset = '0' } = getQueryParams(req);
    const url = `/pokemon?limit=${limit}&offset=${offset}`;

    logger.info({ message: 'List pokemon start', context: logCtx, meta: { url } });
    const data = await fetchPokemon(url, 60_000);
    logger.info({ message: 'List pokemon end', context: logCtx });

    sendJson(res, 200, data);
  });

  router.get('/cache-demo/:idOrName', async (res, req) => {
    const logCtx = 'PokemonRouter.cacheDemo';
    const idOrName = req.getParameter(0);
    const url = `/pokemon/${idOrName}`;

    logger.info({ message: 'Cache demo start', context: logCtx, meta: { idOrName } });

    const t1 = Date.now();
    await fetchPokemon(url, 60_000);
    const d1 = Date.now() - t1;

    const t2 = Date.now();
    await fetchPokemon(url, 60_000);
    const d2 = Date.now() - t2;

    logger.info({ message: 'Cache demo end', context: logCtx, meta: { d1, d2, cacheHit: d2 < d1 } });

    sendJson(res, 200, {
      pokemon: idOrName,
      firstCall: { durationMs: d1 },
      secondCall: { durationMs: d2 },
      cacheHit: d2 < d1,
    });
  });

  router.get('/:idOrName/abilities', async (res, req) => {
    const logCtx = 'PokemonRouter.abilities';
    const idOrName = req.getParameter(0);

    logger.info({ message: 'Get abilities start', context: logCtx, meta: { idOrName } });
    const data = await fetchPokemon(`/pokemon/${idOrName}`, 300_000) as any;
    const abilities = (data?.abilities ?? []).map((a: any) => ({
      name: a.ability?.name,
      isHidden: a.is_hidden,
      slot: a.slot,
    }));
    logger.info({ message: 'Get abilities end', context: logCtx, meta: { count: abilities.length } });

    sendJson(res, 200, { pokemon: idOrName, abilities });
  });

  router.get('/:idOrName/species', async (res, req) => {
    const logCtx = 'PokemonRouter.species';
    const idOrName = req.getParameter(0);

    logger.info({ message: 'Get species start', context: logCtx, meta: { idOrName } });
    const data = await fetchPokemon(`/pokemon-species/${idOrName}`, 300_000);
    logger.info({ message: 'Get species end', context: logCtx });

    sendJson(res, 200, data);
  });

  router.get('/:idOrName', async (res, req) => {
    const logCtx = 'PokemonRouter.getOne';
    const idOrName = req.getParameter(0);

    logger.info({ message: 'Get pokemon start', context: logCtx, meta: { idOrName } });
    const data = await fetchPokemon(`/pokemon/${idOrName}`, 300_000);
    logger.info({ message: 'Get pokemon end', context: logCtx });

    sendJson(res, 200, data);
  });
}

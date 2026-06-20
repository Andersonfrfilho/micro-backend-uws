import { describe, expect, it } from 'bun:test';
import { CircuitBreaker, createCircuitBreaker, getAllCircuitBreakers } from './circuit-breaker';

function makeBreaker(failureThreshold = 3, successThreshold = 2, timeoutMs = 100) {
  return new CircuitBreaker({ name: `test-${Date.now()}`, failureThreshold, successThreshold, timeoutMs });
}

const fail = () => Promise.reject(new Error('boom'));
const ok = () => Promise.resolve('ok');

describe('CircuitBreaker', () => {
  describe('initial state', () => {
    it('starts CLOSED', () => {
      const cb = makeBreaker();
      expect(cb.currentState).toBe('CLOSED');
    });

    it('executes fn and returns result when CLOSED', async () => {
      const cb = makeBreaker();
      const result = await cb.execute(() => Promise.resolve(42));
      expect(result).toBe(42);
    });
  });

  describe('CLOSED → OPEN transition', () => {
    it('opens after failureThreshold consecutive failures', async () => {
      const cb = makeBreaker(3);
      for (let i = 0; i < 3; i++) {
        await cb.execute(fail).catch(() => {});
      }
      expect(cb.currentState).toBe('OPEN');
    });

    it('resets failure counter on success', async () => {
      const cb = makeBreaker(3);
      await cb.execute(fail).catch(() => {});
      await cb.execute(fail).catch(() => {});
      await cb.execute(ok); // resets failures
      await cb.execute(fail).catch(() => {}); // 1 failure again
      expect(cb.currentState).toBe('CLOSED'); // not enough to open
    });
  });

  describe('OPEN state', () => {
    it('fast-fails without calling fn when OPEN', async () => {
      const cb = makeBreaker(1);
      await cb.execute(fail).catch(() => {});
      expect(cb.currentState).toBe('OPEN');

      let called = false;
      const err = await cb.execute(() => { called = true; return ok(); }).catch((e) => e);
      expect(called).toBe(false);
      expect((err as any).circuitOpen).toBe(true);
    });
  });

  describe('OPEN → HALF_OPEN transition', () => {
    it('transitions to HALF_OPEN after timeout', async () => {
      const cb = makeBreaker(1, 2, 50); // 50ms timeout
      await cb.execute(fail).catch(() => {});
      expect(cb.currentState).toBe('OPEN');

      await new Promise((r) => setTimeout(r, 60));

      // Next execute should try (HALF_OPEN) — if fn succeeds, stays HALF_OPEN until successThreshold
      await cb.execute(ok);
      expect(cb.currentState).toBe('HALF_OPEN');
    });
  });

  describe('HALF_OPEN → CLOSED transition', () => {
    it('closes after successThreshold successes in HALF_OPEN', async () => {
      const cb = makeBreaker(1, 2, 50);
      await cb.execute(fail).catch(() => {});
      await new Promise((r) => setTimeout(r, 60));

      await cb.execute(ok); // 1st success in HALF_OPEN
      expect(cb.currentState).toBe('HALF_OPEN');
      await cb.execute(ok); // 2nd success → CLOSED
      expect(cb.currentState).toBe('CLOSED');
    });
  });

  describe('HALF_OPEN → OPEN transition', () => {
    it('reopens on failure in HALF_OPEN', async () => {
      const cb = makeBreaker(1, 2, 50);
      await cb.execute(fail).catch(() => {});
      await new Promise((r) => setTimeout(r, 60));

      await cb.execute(fail).catch(() => {}); // failure in HALF_OPEN → OPEN
      expect(cb.currentState).toBe('OPEN');
    });
  });

  describe('stats()', () => {
    it('returns correct stats when OPEN', async () => {
      const cb = makeBreaker(1, 2, 5_000);
      await cb.execute(fail).catch(() => {});
      const stats = cb.stats();
      expect(stats.state).toBe('OPEN');
      expect(stats.nextAttemptAt).toBeTruthy();
    });

    it('nextAttemptAt is null when CLOSED', () => {
      const cb = makeBreaker();
      expect(cb.stats().nextAttemptAt).toBeNull();
    });
  });

  describe('registry', () => {
    it('createCircuitBreaker registers it globally', () => {
      const name = `registry-test-${Date.now()}`;
      createCircuitBreaker({ name });
      const all = getAllCircuitBreakers();
      expect(all.some((cb) => cb.name === name)).toBe(true);
    });
  });
});

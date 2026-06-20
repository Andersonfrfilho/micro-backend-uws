import { logger } from './logger';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

interface CircuitBreakerOptions {
  name: string;
  /** Consecutive failures before opening the circuit. Default: 5 */
  failureThreshold?: number;
  /** Consecutive successes in HALF_OPEN before closing. Default: 2 */
  successThreshold?: number;
  /** Milliseconds before retrying from OPEN. Default: 30 000 */
  timeoutMs?: number;
}

const registry = new Map<string, CircuitBreaker>();

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private successes = 0;
  private nextAttemptAt = 0;

  readonly name: string;
  private readonly failureThreshold: number;
  private readonly successThreshold: number;
  private readonly timeoutMs: number;

  constructor(opts: Required<CircuitBreakerOptions>) {
    this.name = opts.name;
    this.failureThreshold = opts.failureThreshold;
    this.successThreshold = opts.successThreshold;
    this.timeoutMs = opts.timeoutMs;
  }

  get currentState(): CircuitState {
    return this.state;
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (Date.now() < this.nextAttemptAt) {
        const err = new Error(`Circuit breaker [${this.name}] OPEN`);
        (err as any).circuitOpen = true;
        throw err;
      }
      this.transition('HALF_OPEN');
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    }
  }

  stats() {
    return {
      name: this.name,
      state: this.state,
      failures: this.failures,
      nextAttemptAt: this.state === 'OPEN' ? new Date(this.nextAttemptAt).toISOString() : null,
    };
  }

  private onSuccess(): void {
    this.failures = 0;
    if (this.state === 'HALF_OPEN') {
      this.successes++;
      if (this.successes >= this.successThreshold) {
        this.transition('CLOSED');
      }
    }
  }

  private onFailure(): void {
    this.successes = 0;
    this.failures++;
    if (this.state === 'HALF_OPEN' || this.failures >= this.failureThreshold) {
      this.nextAttemptAt = Date.now() + this.timeoutMs;
      this.transition('OPEN');
    }
  }

  private transition(next: CircuitState): void {
    if (this.state === next) return;
    const from = this.state;
    this.state = next;
    if (next === 'CLOSED') {
      this.failures = 0;
      this.successes = 0;
    }
    logger.warn({
      message: `Circuit breaker [${this.name}]: ${from} → ${next}`,
      context: 'CircuitBreaker',
      meta: { name: this.name, from, to: next, failures: this.failures },
    });
  }
}

export function createCircuitBreaker(opts: CircuitBreakerOptions): CircuitBreaker {
  const cb = new CircuitBreaker({
    failureThreshold: 5,
    successThreshold: 2,
    timeoutMs: 30_000,
    ...opts,
  });
  registry.set(cb.name, cb);
  return cb;
}

export function getAllCircuitBreakers(): CircuitBreaker[] {
  return Array.from(registry.values());
}

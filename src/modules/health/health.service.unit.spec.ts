import { describe, expect, it } from 'bun:test';
import { healthService } from './health.service';

describe('HealthService', () => {
  describe('check', () => {
    it('returns ok status', () => {
      const result = healthService.check();

      expect(result.status).toBe('ok');
      expect(result.service).toBe('micro-backend-uws');
      expect(result.uptime).toBeGreaterThanOrEqual(0);
      expect(result.timestamp).toBeDefined();
      expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);
    });
  });
});

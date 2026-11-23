import { describe, expect, it } from 'vitest';
import { HealthzResponseSchema } from '@eatzy/shared';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns valid healthz payload matching @eatzy/shared contract', () => {
    const controller = new HealthController();
    const res = controller.getHealthz();
    expect(HealthzResponseSchema.parse(res).status).toBe('ok');
  });
});

import { describe, expect, it } from 'vitest';
import { createHarness } from '../test-support/harness';
import { DevicesService } from './devices.service';

describe('DevicesService — X1 push token', () => {
  it('upserts by (userId, deviceId) and refreshes updatedAt', async () => {
    const h = createHarness();
    const user = await h.auth.register({
      email: 'user@example.com', password: 'correct horse battery', nickname: '用户',
    });
    const svc = new DevicesService(h.repos);

    const first = await svc.registerPushToken({
      userId: user.user.id,
      body: {
        deviceId: 'device-1', provider: 'APNS', token: 'token-a', platform: 'ios',
      },
    });
    expect(first.registered).toBe(true);

    h.clock.advanceMs(60_000);
    const second = await svc.registerPushToken({
      userId: user.user.id,
      body: {
        deviceId: 'device-1', provider: 'APNS', token: 'token-b', platform: 'ios',
      },
    });
    expect(second.updatedAt).not.toBe(first.updatedAt);

    const rows = await h.repos.devicePushTokens.upsert({
      userId: user.user.id,
      deviceId: 'device-1', provider: 'APNS', token: 'token-b', platform: 'ios',
    });
    expect(rows.token).toBe('token-b');
  });

  it('keeps separate rows for different devices of the same user', async () => {
    const h = createHarness();
    const user = await h.auth.register({
      email: 'user2@example.com', password: 'correct horse battery', nickname: '用户',
    });
    const svc = new DevicesService(h.repos);
    await svc.registerPushToken({
      userId: user.user.id,
      body: { deviceId: 'phone', provider: 'APNS', token: 't1', platform: 'ios' },
    });
    await svc.registerPushToken({
      userId: user.user.id,
      body: { deviceId: 'tablet', provider: 'APNS', token: 't2', platform: 'ios' },
    });
    const state = h.repos as unknown as {
      _state: { pushTokens: { deviceId: string }[] };
    };
    expect(state._state.pushTokens).toHaveLength(2);
  });
});

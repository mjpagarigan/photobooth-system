import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CameraAdapter, DisplayInfo } from '@grace-booth/shared';

import { CloudCredentialsStore } from '../../src/main/auth/cloud-credentials-store.js';
import type { DeliveryClient } from '../../src/main/cloud/delivery-client.js';
import type { LocalRepository } from '../../src/main/database/repositories.js';
import { HealthService } from '../../src/main/health-service.js';
import { SecretStore, type PlatformSecretProtection } from '../../src/main/storage/secret-store.js';

const FAKE_PROTECTION: PlatformSecretProtection = {
  isAvailable: () => true,
  encryptString: (value) => Buffer.from(`enc:${value}`, 'utf8'),
  decryptString: (buffer) => {
    const text = buffer.toString('utf8');
    if (!text.startsWith('enc:')) throw new Error('corrupt');
    return text.slice(4);
  },
};

function makeCamera(): CameraAdapter {
  return {
    getStatus: vi.fn().mockResolvedValue({
      state: 'ready',
      code: null,
      operatorMessage: 'Camera ready.',
      guestMessage: null,
    }),
  } as unknown as CameraAdapter;
}

function makeRepo(
  overrides: Partial<ReturnType<LocalRepository['getSettings']>> = {},
): LocalRepository {
  return {
    integrityCheck: vi.fn().mockReturnValue(true),
    getSettings: vi.fn().mockReturnValue({
      dualDisplayMode: 'auto',
      googlePhotosEnabled: false,
      googlePhotosEmail: null,
      googlePhotosAlbumId: null,
      googlePhotosAlbumTitle: null,
      ...overrides,
    }),
  } as unknown as LocalRepository;
}

describe('HealthService Google Photos and Displays statuses', () => {
  it('reports Google Photos as unconfigured, degraded, and healthy based on cloud/token/album/failed counts', async () => {
    const getGooglePhotosStatus = vi.fn();
    const delivery = {
      isConfigured: vi.fn().mockReturnValue(true),
      health: vi.fn().mockResolvedValue({ healthy: true, code: null, message: 'Cloud ready.' }),
      getGooglePhotosStatus,
    } as unknown as DeliveryClient;

    // 1. Not set up
    const unconfigured = new HealthService(
      makeCamera(),
      delivery,
      makeRepo(),
      FAKE_PROTECTION,
      () => 100,
    );
    const h1 = await unconfigured.getHealth();
    expect(h1.googlePhotos?.state).toBe('unconfigured');

    // 2. Expired token -> degraded
    getGooglePhotosStatus.mockResolvedValueOnce({
      config: {
        connectedEmail: 'booth@example.org',
        albumId: 'album-1',
        albumTitle: 'Event',
        albumShareUrl: null,
        enabled: true,
      },
      stats: { syncedCount: 5, pendingCount: 0, failedCount: 0, lastSyncedAt: null },
      hasRefreshToken: true,
      hasCredentials: true,
      authValid: false,
      authError: 'Token expired.',
    });
    const expired = new HealthService(
      makeCamera(),
      delivery,
      makeRepo({
        googlePhotosEnabled: true,
        googlePhotosEmail: 'booth@example.org',
        googlePhotosAlbumId: 'album-1',
        googlePhotosAlbumTitle: 'Event',
      }),
      FAKE_PROTECTION,
      () => 100,
    );
    const h2 = await expired.getHealth();
    expect(h2.googlePhotos?.state).toBe('degraded');
    expect(h2.googlePhotos?.code).toBe('google_auth_expired');

    // 3. Healthy
    getGooglePhotosStatus.mockResolvedValueOnce({
      config: {
        connectedEmail: 'booth@example.org',
        albumId: 'album-1',
        albumTitle: 'Event',
        albumShareUrl: null,
        enabled: true,
      },
      stats: { syncedCount: 5, pendingCount: 0, failedCount: 0, lastSyncedAt: null },
      hasRefreshToken: true,
      hasCredentials: true,
      authValid: true,
      authError: null,
    });
    const h3 = await expired.getHealth();
    expect(h3.googlePhotos?.state).toBe('healthy');
    expect(h3.googlePhotos?.message).toContain('Event');
  });

  it('reports 2nd monitor connected vs none across auto, enabled, and disabled modes', async () => {
    const delivery = {
      isConfigured: vi.fn().mockReturnValue(false),
      health: vi.fn().mockResolvedValue({
        healthy: false,
        code: 'cloud_not_configured',
        message: 'Not configured.',
      }),
    } as unknown as DeliveryClient;

    const primaryOnly: DisplayInfo[] = [
      {
        id: 1,
        label: 'Primary',
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        isPrimary: true,
      },
    ];
    const dualDisplays: DisplayInfo[] = [
      ...primaryOnly,
      {
        id: 2,
        label: 'Monitor 2',
        bounds: { x: 1920, y: 0, width: 1280, height: 720 },
        isPrimary: false,
      },
    ];

    const hSingleAuto = await new HealthService(
      makeCamera(),
      delivery,
      makeRepo({ dualDisplayMode: 'auto' }),
      FAKE_PROTECTION,
      () => 100,
      null,
      () => primaryOnly,
    ).getHealth();
    expect(hSingleAuto.displays?.state).toBe('unconfigured');
    expect(hSingleAuto.displays?.message).toContain('No second monitor');

    const hSingleForced = await new HealthService(
      makeCamera(),
      delivery,
      makeRepo({ dualDisplayMode: 'enabled' }),
      FAKE_PROTECTION,
      () => 100,
      null,
      () => primaryOnly,
    ).getHealth();
    expect(hSingleForced.displays?.state).toBe('degraded');

    const hDual = await new HealthService(
      makeCamera(),
      delivery,
      makeRepo({ dualDisplayMode: 'auto' }),
      FAKE_PROTECTION,
      () => 100,
      null,
      () => dualDisplays,
    ).getHealth();
    expect(hDual.displays?.state).toBe('healthy');
    expect(hDual.displays?.message).toContain('2nd monitor connected');
  });
});

describe('CloudCredentialsStore', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('seals, loads, and clears booth cloud credentials using SecretStore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'grace-booth-cloud-creds-'));
    dirs.push(dir);
    const secretsDir = join(dir, 'secrets');
    mkdirSync(secretsDir, { recursive: true });
    const secrets = new SecretStore(secretsDir, FAKE_PROTECTION);
    const store = new CloudCredentialsStore(secrets);

    expect(store.load()).toBeNull();
    store.save({
      supabaseUrl: 'https://demo.supabase.co',
      supabasePublishableKey: 'sb_publishable_123',
      email: 'booth@example.org',
      password: 'secret-password',
    });

    expect(store.load()).toEqual({
      supabaseUrl: 'https://demo.supabase.co',
      supabasePublishableKey: 'sb_publishable_123',
      email: 'booth@example.org',
      password: 'secret-password',
    });

    store.clear();
    expect(store.load()).toBeNull();
  });
});

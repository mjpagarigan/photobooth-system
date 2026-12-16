import type { AdminHealth, CameraAdapter, DisplayInfo, PrinterHealth } from '@grace-booth/shared';

import type { DeliveryClient } from './cloud/delivery-client.js';
import type { LocalRepository } from './database/repositories.js';
import type { PlatformSecretProtection } from './storage/secret-store.js';

export class HealthService {
  constructor(
    private readonly camera: CameraAdapter,
    private readonly delivery: DeliveryClient,
    private readonly repository: LocalRepository,
    private readonly protection: PlatformSecretProtection,
    private readonly now: () => number = Date.now,
    private readonly printer: (() => PrinterHealth) | null = null,
    private readonly displays: (() => DisplayInfo[]) | null = null,
  ) {}

  async getHealth(): Promise<AdminHealth> {
    const checkedAt = this.now();
    const [camera, cloud] = await Promise.all([
      this.camera.getStatus().catch(() => null),
      this.delivery.health().catch(() => ({
        healthy: false,
        code: 'cloud_health_failed',
        message: 'Cloud health could not be checked.',
      })),
    ]);
    const databaseHealthy = this.repository.integrityCheck();
    const encryptionHealthy = this.protection.isAvailable();
    const settings = this.repository.getSettings();
    const googlePhotos = await this.evaluateGooglePhotosHealth(cloud.healthy, checkedAt);
    const displays = this.displays
      ? displaysServiceHealth(this.displays(), settings.dualDisplayMode, checkedAt)
      : undefined;
    return {
      camera: {
        state:
          camera?.state === 'ready'
            ? 'healthy'
            : camera?.state === 'unsupported'
              ? 'unavailable'
              : 'degraded',
        code: camera?.code ?? (camera ? null : 'camera_health_failed'),
        message: camera?.operatorMessage ?? 'Camera health could not be checked.',
        checkedAt,
      },
      cloud: {
        state: cloud.healthy
          ? 'healthy'
          : this.delivery.isConfigured()
            ? 'degraded'
            : 'unconfigured',
        code: cloud.code,
        message: cloud.message,
        checkedAt,
      },
      database: {
        state: databaseHealthy ? 'healthy' : 'unavailable',
        code: databaseHealthy ? null : 'database_integrity_failed',
        message: databaseHealthy
          ? 'Local database is healthy.'
          : 'Local database needs operator attention.',
        checkedAt,
      },
      encryption: {
        state: encryptionHealthy ? 'healthy' : 'unavailable',
        code: encryptionHealthy ? null : 'secure_storage_unavailable',
        message: encryptionHealthy
          ? 'Windows secure storage is available.'
          : 'Windows secure storage is unavailable.',
        checkedAt,
      },
      ...(this.printer ? { printer: printerServiceHealth(this.printer()) } : {}),
      googlePhotos,
      ...(displays ? { displays } : {}),
    };
  }

  private async evaluateGooglePhotosHealth(
    cloudHealthy: boolean,
    checkedAt: number,
  ): Promise<AdminHealth['camera']> {
    const settings = this.repository.getSettings();
    const rawAlbumId = settings.googlePhotosAlbumId?.trim();
    const albumId = rawAlbumId && rawAlbumId.length > 0 ? rawAlbumId : null;

    if (!settings.googlePhotosEnabled && !settings.googlePhotosEmail && !albumId) {
      return {
        state: 'unconfigured',
        code: null,
        message: 'Google Photos sync is not set up.',
        checkedAt,
      };
    }

    if (!cloudHealthy || !this.delivery.isConfigured()) {
      return {
        state: 'degraded',
        code: 'cloud_unavailable',
        message: 'Connect Cloud delivery to check Google Photos sync.',
        checkedAt,
      };
    }

    if (!this.delivery.getGooglePhotosStatus) {
      return {
        state: 'unconfigured',
        code: null,
        message: 'Google Photos sync is not set up.',
        checkedAt,
      };
    }

    try {
      const gp = await this.delivery.getGooglePhotosStatus(albumId);
      if (!gp.hasCredentials) {
        return {
          state: 'degraded',
          code: 'google_credentials_missing',
          message: 'Google OAuth secrets are missing in Supabase.',
          checkedAt,
        };
      }
      if (!gp.config.connectedEmail && !settings.googlePhotosEnabled) {
        return {
          state: 'unconfigured',
          code: null,
          message: 'Google Photos sync is not set up.',
          checkedAt,
        };
      }
      if (!gp.hasRefreshToken || gp.authValid === false) {
        return {
          state: 'degraded',
          code: 'google_auth_expired',
          message: 'Google authorization expired. Re-authorize in Google Photos.',
          checkedAt,
        };
      }
      if (!settings.googlePhotosEnabled) {
        return {
          state: 'unconfigured',
          code: 'google_sync_disabled',
          message: 'Connected, live sync turned off on this laptop.',
          checkedAt,
        };
      }
      if (!albumId) {
        return {
          state: 'degraded',
          code: 'google_album_missing',
          message: 'Select or create a target album in Google Photos.',
          checkedAt,
        };
      }
      if (gp.stats.failedCount > 0) {
        return {
          state: 'degraded',
          code: 'google_sync_failed',
          message: `${gp.stats.failedCount} photo sync(s) failed. Open Google Photos to retry.`,
          checkedAt,
        };
      }
      const rawTitle = settings.googlePhotosAlbumTitle?.trim();
      const targetName = rawTitle && rawTitle.length > 0 ? rawTitle : 'selected album';
      return {
        state: 'healthy',
        code: null,
        message: `Syncing to "${targetName}".`,
        checkedAt,
      };
    } catch {
      return {
        state: 'degraded',
        code: 'google_status_failed',
        message: 'Google Photos status could not be checked.',
        checkedAt,
      };
    }
  }
}

function displaysServiceHealth(
  displays: DisplayInfo[],
  dualMode: 'auto' | 'enabled' | 'disabled',
  checkedAt: number,
): AdminHealth['camera'] {
  const secondary = displays.find((display) => !display.isPrimary) ?? displays[1] ?? null;
  if (displays.length >= 2 && secondary) {
    if (dualMode === 'disabled') {
      return {
        state: 'unconfigured',
        code: 'dual_display_disabled',
        message: `2nd monitor detected (${secondary.bounds.width}×${secondary.bounds.height}), single-screen mode selected.`,
        checkedAt,
      };
    }
    return {
      state: 'healthy',
      code: null,
      message: `2nd monitor connected (${secondary.bounds.width}×${secondary.bounds.height}).`,
      checkedAt,
    };
  }
  if (dualMode === 'enabled') {
    return {
      state: 'degraded',
      code: 'second_monitor_missing',
      message: 'No second monitor connected while Dual display is forced on.',
      checkedAt,
    };
  }
  return {
    state: 'unconfigured',
    code: 'single_display',
    message: 'No second monitor connected.',
    checkedAt,
  };
}

function printerServiceHealth(health: PrinterHealth): AdminHealth['camera'] {
  return {
    state:
      health.status === 'ready' || health.status === 'printing'
        ? 'healthy'
        : health.status === 'unconfigured'
          ? 'unconfigured'
          : 'degraded',
    code:
      health.status === 'ready' || health.status === 'printing' ? null : `printer_${health.status}`,
    message: health.message,
    checkedAt: health.checkedAt,
  };
}

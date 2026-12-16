import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';

import {
  BOOTH_SNAPSHOT_EVENT,
  CAMERA_CONFIG_EVENT,
  CAMERA_PREVIEW_FRAME_EVENT,
  DISPLAYS_CHANGED_EVENT,
  FrameLayoutSchema,
  QR_STATION_EVENT,
  IpcContracts,
  hasLivePreviewCameraAdapter,
  type AdminSettings,
  type CameraAdapterKind,
  type GooglePhotosConfig,
  type GooglePhotosStatus,
  type IpcChannel,
  type IpcRequest,
  type RpcError,
  type UploadJobSummary,
} from '@grace-booth/shared';
import {
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
} from 'electron';
import { ZodError } from 'zod';

import type { AdminSessionService } from '../auth/admin-sessions.js';
import { assertOperatorBootstrapComplete } from '../auth/bootstrap-guard.js';
import type { CloudCredentialsStore } from '../auth/cloud-credentials-store.js';
import type { CloudSessionStore } from '../auth/cloud-session-store.js';
import type { LanCertificateService } from '../auth/lan-certificate-service.js';
import type { PasscodeService } from '../auth/passcode-service.js';
import type { DynamicCameraAdapter } from '../camera/dynamic-camera-adapter.js';
import type { RendererFrameBroker } from '../camera/renderer-frame-broker.js';
import { DeliveryFailure, type DeliveryClient } from '../cloud/delivery-client.js';
import type { UploadQueue } from '../cloud/upload-queue.js';
import type { RecentGalleryService } from '../gallery/recent-gallery-service.js';
import type { LocalRepository, StoredUploadJob } from '../database/repositories.js';
import { AppError } from '../errors.js';
import { createStarterSlots, type FrameService } from '../frame/frame-service.js';
import type { HealthService } from '../health-service.js';
import { assertPrivateIpv4 } from '../server/network-boundary.js';
import type { BoothWorkflow } from '../workflow/booth-workflow.js';
import type { DisplayManager } from '../security/display-manager.js';
import type { PrintService } from '../print/print-service.js';
import { registerPrintHandlers } from './print-ipc.js';
import { assertTrustedIpcSender } from './sender-trust.js';

export type IpcDependencies = {
  workflow: BoothWorkflow;
  camera: DynamicCameraAdapter;
  passcodes: PasscodeService;
  adminSessions: AdminSessionService;
  repository: LocalRepository;
  frameService: FrameService;
  certificates: LanCertificateService;
  health: HealthService;
  delivery: DeliveryClient;
  cloudSessions?: CloudSessionStore;
  cloudCredentials?: CloudCredentialsStore;
  uploadQueue: UploadQueue;
  cameraFrames: RendererFrameBroker;
  recentGallery: RecentGalleryService;
  displayManager?: DisplayManager;
  print?: PrintService;
  logger?: { warn(obj: unknown, msg: string): void };
  rendererOrigin: string;
  onNetworkSettingsChanged(): void;
};

export function registerIpcHandlers(dependencies: IpcDependencies): () => void {
  const channels: IpcChannel[] = [];
  const pendingFrames = new Map<string, string>();
  const activePreviewSenders = new Map<number, CameraAdapterKind | undefined>();
  const previewCleanupAttached = new Set<number>();
  const register = <C extends IpcChannel>(
    channel: C,
    handler: (event: IpcMainInvokeEvent, input: IpcRequest<C>) => unknown,
  ): void => {
    channels.push(channel);
    ipcMain.handle(channel, async (event, untrustedInput: unknown) => {
      try {
        assertTrustedSender(event, dependencies.rendererOrigin);
        const input = IpcContracts[channel].request.parse(untrustedInput) as IpcRequest<C>;
        const data = await handler(event, input);
        return IpcContracts[channel].response.parse({ ok: true, data });
      } catch (error) {
        return IpcContracts[channel].response.parse({ ok: false, error: rpcError(error) });
      }
    });
  };

  const requireAdmin = (event: IpcMainInvokeEvent): void => {
    dependencies.adminSessions.requireRenderer(event.sender.id);
  };

  register('qr-station:get-state', () => dependencies.workflow.getQrStationState());
  register('qr-station:dismiss', (_event, input) =>
    dependencies.workflow.dismissQrStation(input?.sessionId),
  );
  register('qr-station:retry-upload', (_event, input) =>
    dependencies.workflow.retryQrStationUpload(input.sessionId),
  );
  register('qr-station:finish-offline', (_event, input) =>
    dependencies.workflow.finishQrStationOffline(input.sessionId),
  );
  register('admin:google-photos:get-status', async (event, input) => {
    requireAdmin(event);
    const localSettings = dependencies.repository.getSettings();
    const verifyAuth = Boolean(input?.verifyAuth);
    let remoteStatus: GooglePhotosStatus | null = null;
    try {
      if (dependencies.delivery.isConfigured() && dependencies.delivery.getGooglePhotosStatus) {
        remoteStatus = await dependencies.delivery.getGooglePhotosStatus(
          localSettings.googlePhotosAlbumId,
          { verifyAuth },
        );
      } else if (verifyAuth) {
        throw new AppError(
          'cloud_unconfigured',
          'Connect Cloud delivery before checking Google Photos status.',
        );
      }
    } catch (error) {
      if (verifyAuth) {
        throw error;
      }
      dependencies.logger?.warn(
        { code: error instanceof DeliveryFailure ? error.code : 'unknown' },
        'google photos status unavailable; using cached local settings',
      );
    }

    if (remoteStatus) {
      if (remoteStatus.config.connectedEmail !== localSettings.googlePhotosEmail) {
        dependencies.repository.setGooglePhotosConfig(
          {
            connectedEmail: remoteStatus.config.connectedEmail,
            albumId: localSettings.googlePhotosAlbumId,
            albumTitle: localSettings.googlePhotosAlbumTitle,
            albumShareUrl: localSettings.googlePhotosAlbumShareUrl,
            enabled: localSettings.googlePhotosEnabled,
          },
          Date.now(),
          { bumpRevision: false },
        );
      }
      return {
        ...remoteStatus,
        config: {
          connectedEmail: remoteStatus.config.connectedEmail,
          albumId: localSettings.googlePhotosAlbumId,
          albumTitle: localSettings.googlePhotosAlbumTitle,
          albumShareUrl: localSettings.googlePhotosAlbumShareUrl,
          enabled: localSettings.googlePhotosEnabled,
        },
      };
    }

    return {
      config: {
        connectedEmail: localSettings.googlePhotosEmail,
        albumId: localSettings.googlePhotosAlbumId,
        albumTitle: localSettings.googlePhotosAlbumTitle,
        albumShareUrl: localSettings.googlePhotosAlbumShareUrl,
        enabled: localSettings.googlePhotosEnabled,
      },
      stats: {
        syncedCount: 0,
        pendingCount: 0,
        failedCount: 0,
        lastSyncedAt: null,
      },
      hasRefreshToken: false,
      hasCredentials: true,
      authValid: false,
      authError: dependencies.delivery.isConfigured()
        ? 'Cloud delivery is unreachable. Reconnect Cloud delivery and check again.'
        : 'Cloud delivery is not configured.',
    };
  });

  register('admin:google-photos:save-config', (event, input) => {
    requireAdmin(event);
    const current = dependencies.repository.getSettings();
    const config: GooglePhotosConfig = {
      connectedEmail: input.connectedEmail ?? current.googlePhotosEmail ?? null,
      albumId: input.albumId ?? null,
      albumTitle: input.albumTitle ?? null,
      albumShareUrl: input.albumShareUrl ?? null,
      enabled: input.enabled ?? false,
    };
    dependencies.repository.setGooglePhotosConfig(config);
    return config;
  });

  register('admin:google-photos:create-album', async (event, input) => {
    requireAdmin(event);
    const title = input.title.trim();
    const current = dependencies.repository.getSettings();
    if (!dependencies.delivery.isConfigured() || !dependencies.delivery.createGooglePhotosAlbum) {
      throw new AppError(
        'cloud_unconfigured',
        'Connect Cloud delivery before creating a Google Photos album.',
      );
    }
    const created = await dependencies.delivery.createGooglePhotosAlbum(title);
    dependencies.repository.setGooglePhotosConfig({
      connectedEmail: current.googlePhotosEmail,
      albumId: created.albumId,
      albumTitle: created.albumTitle,
      albumShareUrl: created.shareUrl,
      enabled: true,
    });
    return created;
  });

  register('admin:google-photos:list-albums', async (event) => {
    requireAdmin(event);
    if (!dependencies.delivery.isConfigured() || !dependencies.delivery.listGooglePhotosAlbums) {
      throw new AppError(
        'cloud_unconfigured',
        'Connect Cloud delivery before browsing Google Photos albums.',
      );
    }
    return await dependencies.delivery.listGooglePhotosAlbums();
  });

  register('admin:google-photos:sync-now', async (event) => {
    requireAdmin(event);
    if (!dependencies.delivery.isConfigured() || !dependencies.delivery.syncGooglePhotosNow) {
      throw new AppError(
        'cloud_unconfigured',
        'Connect Cloud delivery before syncing Google Photos.',
      );
    }
    return await dependencies.delivery.syncGooglePhotosNow();
  });

  register('admin:google-photos:resolve-album', async (event, input) => {
    requireAdmin(event);
    const shareUrl = input.shareUrl.trim();
    if (!dependencies.delivery.isConfigured() || !dependencies.delivery.resolveGooglePhotosAlbum) {
      throw new AppError(
        'cloud_unconfigured',
        'Connect Cloud delivery before resolving a Google Photos album.',
      );
    }
    return await dependencies.delivery.resolveGooglePhotosAlbum(shareUrl);
  });

  register('admin:google-photos:test-upload', async (event) => {
    requireAdmin(event);
    const localSettings = dependencies.repository.getSettings();
    const albumId = localSettings.googlePhotosAlbumId?.trim() ?? '';
    if (!albumId) {
      return {
        success: false,
        message:
          'Select or create a Google Photos album on this laptop before running a test upload.',
      };
    }
    if (!dependencies.delivery.isConfigured() || !dependencies.delivery.testGooglePhotosUpload) {
      return {
        success: false,
        message: 'Connect Cloud delivery before running a Google Photos test upload.',
      };
    }
    try {
      return await dependencies.delivery.testGooglePhotosUpload(
        albumId,
        localSettings.googlePhotosAlbumTitle,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach Google Photos.';
      return { success: false, message: msg };
    }
  });

  register('admin:google-photos:disconnect', async (event) => {
    requireAdmin(event);
    if (dependencies.delivery.isConfigured() && dependencies.delivery.disconnectGooglePhotos) {
      await dependencies.delivery.disconnectGooglePhotos();
    }
    dependencies.repository.setGooglePhotosConfig({
      connectedEmail: null,
      albumId: null,
      albumTitle: null,
      albumShareUrl: null,
      enabled: false,
    });
    return {};
  });

  register('admin:open-external-url', async (event, input) => {
    requireAdmin(event);
    await shell.openExternal(input.url);
    return {};
  });

  register('admin:get-displays', (event) => {
    requireAdmin(event);
    return dependencies.displayManager?.getDisplays() ?? [];
  });
  register('admin:swap-displays', (event) => {
    requireAdmin(event);
    return dependencies.displayManager ? dependencies.displayManager.swapDisplays() : [];
  });
  register('admin:save-dual-display-settings', (event, input) => {
    requireAdmin(event);
    const settings = {
      mode: input.mode ?? 'auto',
      swapDisplays: input.swapDisplays ?? false,
      qrDismissSeconds: input.qrDismissSeconds ?? 45,
    };
    if (dependencies.displayManager) {
      return dependencies.displayManager.setDualDisplaySettings(settings);
    }
    dependencies.repository.setDualDisplaySettings(
      settings.mode,
      settings.swapDisplays,
      settings.qrDismissSeconds,
    );
    return settings;
  });

  register('booth:get-snapshot', () => dependencies.workflow.getSnapshot());
  register('booth:start', () => {
    assertOperatorBootstrapComplete(dependencies.passcodes.isConfigured());
    return dependencies.workflow.start();
  });
  register('booth:accept-shot', (_event, input) =>
    dependencies.workflow.acceptShot(input.shotNumber),
  );
  register('booth:retake-shot', (_event, input) =>
    dependencies.workflow.retakeShot(input.shotNumber),
  );
  register('booth:retake-all', () => dependencies.workflow.retakeAll());
  register('booth:accept-photos', (_event, input) =>
    dependencies.workflow.acceptPhotos(input.frameId, input.print ?? null),
  );
  register('booth:retry-upload', () => dependencies.workflow.retryUpload());
  register('booth:finish-offline', () => dependencies.workflow.finishOffline());
  register('booth:done', () => dependencies.workflow.done());
  register('booth:cancel-session', () => dependencies.workflow.cancelSession());
  register('booth:get-cameras', async () => {
    const status = await dependencies.camera.getStatus();
    const settings = dependencies.repository.getSettings();
    return {
      adapter: dependencies.camera.getActiveAdapterKind(),
      deviceId: dependencies.camera.getDeviceId(),
      resolution: settings.cameraResolution,
      zoomPercent: settings.cameraZoomPercent,
      alwaysActive: settings.webcamAlwaysActive,
      status,
    };
  });
  register('booth:set-camera', async (_event, input) => {
    const status = await dependencies.camera.switchAdapter(input.adapter, input.deviceId ?? null);
    const settings = dependencies.repository.setCameraSettings(
      input.adapter,
      input.deviceId ?? null,
      input.resolution,
      Date.now(),
      input.alwaysActive,
      input.zoomPercent,
    );
    dependencies.workflow.setCameraPreviewEnabled(hasLivePreviewCameraAdapter(input.adapter));
    const cameraConfig = {
      adapter: input.adapter,
      deviceId: input.deviceId ?? null,
      resolution: input.resolution,
      zoomPercent: settings.cameraZoomPercent,
      alwaysActive: input.alwaysActive,
      status,
    };
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(CAMERA_CONFIG_EVENT, cameraConfig);
    }
    return cameraConfig;
  });
  register('booth:submit-camera-frame', (_event, input) => {
    dependencies.cameraFrames.submitFrame(input.captureId, Buffer.from(input.jpegBase64, 'base64'));
    return {};
  });
  register('booth:set-camera-preview', async (event, input) => {
    const senderId = event.sender.id;
    if (input.active) {
      activePreviewSenders.set(senderId, input.adapter);
      if (!previewCleanupAttached.has(senderId)) {
        previewCleanupAttached.add(senderId);
        event.sender.once('destroyed', () => {
          previewCleanupAttached.delete(senderId);
          const adapter = activePreviewSenders.get(senderId);
          activePreviewSenders.delete(senderId);
          if (activePreviewSenders.size === 0) {
            void dependencies.camera.setLivePreviewActive(false, adapter).catch(() => undefined);
          }
        });
      }
      await dependencies.camera.setLivePreviewActive(true, input.adapter);
    } else {
      activePreviewSenders.delete(senderId);
      if (activePreviewSenders.size === 0) {
        await dependencies.camera.setLivePreviewActive(false, input.adapter);
      }
    }
    return {};
  });

  register('gallery:get-recent', (_event, input) => dependencies.recentGallery.getRecent(input));

  register('admin:get-auth-status', (event) => ({
    configured: dependencies.passcodes.isConfigured(),
    authenticated: dependencies.adminSessions.rendererStatus(event.sender.id) !== null,
    expiresAt: dependencies.adminSessions.rendererStatus(event.sender.id),
  }));
  register('admin:login', async (event, input) => {
    const key = `renderer:${event.sender.id}`;
    dependencies.adminSessions.assertLoginAllowed(key);
    const valid = await dependencies.passcodes.verify(input.passcode);
    dependencies.adminSessions.recordLoginResult(key, valid);
    if (!valid) throw new AppError('invalid_passcode', 'The passcode is incorrect.');
    const expiresAt = dependencies.adminSessions.authenticateRenderer(event.sender.id);
    return { configured: true, authenticated: true, expiresAt };
  });
  register('admin:logout', (event) => {
    dependencies.adminSessions.logoutRenderer(event.sender.id);
    return {};
  });
  register('admin:bootstrap-passcode', async (event, input) => {
    await dependencies.passcodes.bootstrap(input.passcode);
    const expiresAt = dependencies.adminSessions.authenticateRenderer(event.sender.id);
    return { configured: true, authenticated: true, expiresAt };
  });
  register('admin:change-passcode', async (event, input) => {
    requireAdmin(event);
    await dependencies.passcodes.change(input.currentPasscode, input.newPasscode);
    dependencies.adminSessions.clear();
    return {};
  });
  register('admin:get-settings', async (event) => {
    requireAdmin(event);
    return await adminSettings(dependencies);
  });
  register('admin:save-settings', async (event, input) => {
    requireAdmin(event);
    if (input.lanEnabled) {
      assertPrivateIpv4(input.lanBindHost);
      if (!dependencies.repository.getSettings().lanTlsSecretRef) {
        throw new AppError(
          'lan_tls_required',
          'Choose a PFX certificate before enabling LAN access.',
        );
      }
    }
    dependencies.repository.updateSettings(input);
    dependencies.onNetworkSettingsChanged();
    return await adminSettings(dependencies);
  });
  register('admin:save-capture-settings', async (event, input) => {
    requireAdmin(event);
    dependencies.repository.setCaptureSettings(input);
    dependencies.workflow.refreshIdleSnapshot();
    return await adminSettings(dependencies);
  });
  register('admin:list-frames', (event) => {
    requireAdmin(event);
    return dependencies.frameService.getFrameSummaries();
  });
  register('admin:choose-frame', async (event) => {
    requireAdmin(event);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const dialogOptions: OpenDialogOptions = {
      title: 'Choose a transparent PNG frame',
      properties: ['openFile'],
      filters: [{ name: 'Transparent PNG', extensions: ['png'] }],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    const selected = result.filePaths[0];
    if (result.canceled || !selected) return null;
    const bytes = await readFile(selected);
    const inspected = await dependencies.frameService.inspectFrame(bytes);
    const candidateId = randomUUID();
    pendingFrames.set(candidateId, selected);
    return { candidateId, suggestedName: basename(selected, '.png'), ...inspected };
  });
  register('admin:add-frame', async (event, input) => {
    requireAdmin(event);
    const selected = pendingFrames.get(input.candidateId);
    if (!selected) throw new AppError('frame_candidate_missing', 'Choose the PNG again.');
    pendingFrames.delete(input.candidateId);
    const bytes = await readFile(selected);
    const inspected = await dependencies.frameService.inspectFrame(bytes);
    const frame = await dependencies.frameService.importFrame(
      input.name,
      bytes,
      createStarterSlots(input.shotCount, inspected.width, inspected.height),
    );
    dependencies.workflow.refreshIdleSnapshot();
    return dependencies.frameService.toSummary(frame);
  });
  register('admin:replace-frame-image', async (event, input) => {
    requireAdmin(event);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const dialogOptions: OpenDialogOptions = {
      title: 'Choose a replacement transparent PNG frame',
      properties: ['openFile'],
      filters: [{ name: 'Transparent PNG', extensions: ['png'] }],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    const selected = result.filePaths[0];
    if (result.canceled || !selected) return null;
    const frame = await dependencies.frameService.replaceFrameArtwork(
      input.frameId,
      await readFile(selected),
    );
    return dependencies.frameService.toSummary(frame);
  });
  register('admin:update-frame-layout', (event, input) => {
    requireAdmin(event);
    const summary = dependencies.frameService.toSummary(
      dependencies.frameService.updateLayout(
        input.frameId,
        input.name,
        FrameLayoutSchema.parse(input.slots),
        input.expectedRevision,
      ),
    );
    dependencies.workflow.refreshIdleSnapshot();
    return summary;
  });
  register('admin:delete-frame', (event, input) => {
    requireAdmin(event);
    const summaries = dependencies.frameService
      .deleteFrame(input.frameId)
      .map((frame) => dependencies.frameService.toSummary(frame));
    dependencies.workflow.refreshIdleSnapshot();
    return summaries;
  });
  register('admin:activate-frame', (event, input) => {
    requireAdmin(event);
    const summary = dependencies.frameService.toSummary(
      dependencies.frameService.activateFrame(input.frameId),
    );
    dependencies.workflow.refreshIdleSnapshot();
    return summary;
  });
  register('admin:move-frame', (event, input) => {
    requireAdmin(event);
    return dependencies.frameService
      .moveFrame(input.frameId, input.direction)
      .map((frame) => dependencies.frameService.toSummary(frame));
  });
  register('admin:choose-lan-certificate', async (event, input) => {
    requireAdmin(event);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const dialogOptions: OpenDialogOptions = {
      title: 'Choose the LAN HTTPS certificate',
      properties: ['openFile'],
      filters: [{ name: 'PKCS #12 certificate', extensions: ['pfx', 'p12'] }],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    const selected = result.filePaths[0];
    if (result.canceled || !selected) return null;
    const certificate = dependencies.certificates.importPfx(
      await readFile(selected),
      input.passphrase,
    );
    dependencies.onNetworkSettingsChanged();
    return { message: `Certificate fingerprint ${certificate.fingerprint}` };
  });
  register('admin:list-upload-jobs', (event, input) => {
    requireAdmin(event);
    const cursor = input.cursor === null ? null : Number(input.cursor);
    if (cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 0)) {
      throw new AppError('invalid_cursor', 'The upload-queue cursor is invalid.');
    }
    const items = dependencies.repository
      .listUploadJobs(input.limit, cursor)
      .map((job) => uploadSummary(job, dependencies.repository));
    return {
      items,
      nextCursor: items.length === input.limit ? String(items.at(-1)?.updatedAt) : null,
    };
  });
  register('admin:retry-upload', (event, input) => {
    requireAdmin(event);
    const job = dependencies.repository.retryUpload(input.uploadJobId);
    dependencies.uploadQueue.wake();
    return uploadSummary(job, dependencies.repository);
  });
  register('admin:get-health', async (event) => {
    requireAdmin(event);
    return dependencies.health.getHealth();
  });
  register('admin:restart-session', (event, input) => {
    requireAdmin(event);
    return dependencies.workflow.restartSession(input.sessionId);
  });
  register('admin:connect-cloud', async (event, input) => {
    requireAdmin(event);
    if (input.supabaseUrl && input.supabasePublishableKey) {
      dependencies.delivery.reconfigure({
        url: input.supabaseUrl,
        publishableKey: input.supabasePublishableKey,
      });
      dependencies.repository.setCloudSettings(input.supabaseUrl, null, Date.now());
    }
    await dependencies.delivery.connect(input.email, input.password);
    const activeOptions = dependencies.delivery.getConfiguredOptions?.() ?? {
      url: input.supabaseUrl ?? null,
      publishableKey: input.supabasePublishableKey ?? null,
    };
    dependencies.cloudCredentials?.save({
      email: input.email.trim(),
      password: input.password,
      supabaseUrl: input.supabaseUrl ?? activeOptions.url ?? null,
      supabasePublishableKey: input.supabasePublishableKey ?? activeOptions.publishableKey ?? null,
    });
    dependencies.uploadQueue.resumeAuthenticationPaused();
    return { message: 'The dedicated booth cloud account is connected.' };
  });

  const unsubscribeSnapshot = dependencies.workflow.subscribe((snapshot) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(BOOTH_SNAPSHOT_EVENT, snapshot);
    }
  });
  const unsubscribeQr = dependencies.workflow.subscribeQrStation((state) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(QR_STATION_EVENT, state);
    }
  });
  const unsubscribePreviewFrames = dependencies.camera.subscribePreviewFrames((frame) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(CAMERA_PREVIEW_FRAME_EVENT, frame);
    }
  });
  const unsubscribeDisplays =
    dependencies.displayManager?.onChange((displays) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(DISPLAYS_CHANGED_EVENT, displays);
      }
    }) ?? (() => undefined);
  const unsubscribePrint = registerPrintHandlers(register, requireAdmin, dependencies.print);
  return () => {
    pendingFrames.clear();
    activePreviewSenders.clear();
    previewCleanupAttached.clear();
    unsubscribeSnapshot();
    unsubscribeQr();
    unsubscribePreviewFrames();
    unsubscribeDisplays();
    unsubscribePrint();
    for (const channel of channels) ipcMain.removeHandler(channel);
  };
}

async function adminSettings(dependencies: IpcDependencies): Promise<AdminSettings> {
  const settings = dependencies.repository.getSettings();
  const library = dependencies.frameService.getFrameSummaries();
  const activeFrame =
    library.find((frame) => frame.id === settings.activeFrameId) ?? library[0] ?? null;
  const cloudHealth = await dependencies.delivery
    .health()
    .catch(() => ({ healthy: false, code: 'cloud_health_failed', message: '' }));
  const sealedCredentials = cloudHealth.healthy
    ? (dependencies.cloudCredentials?.load() ?? null)
    : null;
  const cloudSession = cloudHealth.healthy ? (dependencies.cloudSessions?.load() ?? null) : null;
  const activeCloudOptions = cloudHealth.healthy
    ? (dependencies.delivery.getConfiguredOptions?.() ?? {
        url: settings.supabaseUrl,
        publishableKey: settings.supabasePublishableKey,
      })
    : { url: null, publishableKey: null };

  return {
    googleFormsUrl: settings.googleFormsUrl,
    recruitmentButtonText: settings.recruitmentButtonText,
    localRetentionDays: 60,
    cloudRetentionDays: 30,
    lan: {
      enabled: settings.lanEnabled,
      bindHost: settings.lanBindHost,
      port: settings.lanPort,
      tlsConfigured: settings.lanTlsSecretRef !== null,
      certificateFingerprint: settings.lanCertificateFingerprint,
    },
    activeFrame,
    frames: library,
    cameraAdapter: settings.cameraAdapter,
    cameraDeviceId: settings.cameraDeviceId,
    cameraResolution: settings.cameraResolution,
    webcamAlwaysActive: settings.webcamAlwaysActive,
    supabaseUrl: cloudHealth.healthy
      ? (sealedCredentials?.supabaseUrl ?? settings.supabaseUrl ?? activeCloudOptions.url ?? null)
      : null,
    supabasePublishableKey: cloudHealth.healthy
      ? (sealedCredentials?.supabasePublishableKey ??
        settings.supabasePublishableKey ??
        activeCloudOptions.publishableKey ??
        null)
      : null,
    boothAccountEmail: cloudHealth.healthy
      ? (sealedCredentials?.email ?? cloudSession?.email ?? null)
      : null,
    boothAccountPassword: cloudHealth.healthy ? (sealedCredentials?.password ?? null) : null,
    dualDisplay: {
      mode: settings.dualDisplayMode,
      swapDisplays: settings.swapDisplays,
      qrDismissSeconds: settings.qrDismissSeconds,
    },
    googlePhotos: {
      connectedEmail: settings.googlePhotosEmail,
      albumId: settings.googlePhotosAlbumId,
      albumTitle: settings.googlePhotosAlbumTitle,
      albumShareUrl: settings.googlePhotosAlbumShareUrl,
      enabled: settings.googlePhotosEnabled,
    },
    capture: {
      countdownSeconds: settings.captureCountdownSeconds,
      reviewMode: settings.captureReviewMode,
    },
    revision: settings.revision,
  };
}

function uploadSummary(job: StoredUploadJob, repository: LocalRepository): UploadJobSummary {
  const session = repository.getSession(job.sessionId);
  const collageAsset = session?.collageAssetId ? repository.getAsset(session.collageAssetId) : null;
  const activeCollage = collageAsset?.cleanupState === 'active' ? collageAsset : null;
  const frame = session?.selectedFrameId ? repository.getFrame(session.selectedFrameId) : null;
  return {
    id: job.id,
    sessionId: job.sessionId,
    state: job.state,
    attemptCount: job.attemptCount,
    automaticRetryIndex: job.automaticRetryIndex,
    nextAttemptAt: job.nextAttemptAt,
    lastErrorCode: job.lastErrorCode,
    lastErrorMessage: job.lastErrorMessage,
    previewUrl: activeCollage ? `grace-booth-media://thumb/${activeCollage.id}` : null,
    capturedAt: session?.createdAt ?? job.createdAt,
    frameName: frame?.name ?? null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function assertTrustedSender(event: IpcMainInvokeEvent, expectedOrigin: string): void {
  assertTrustedIpcSender(
    event.senderFrame?.url ?? null,
    event.senderFrame !== null && event.senderFrame === event.sender.mainFrame,
    expectedOrigin,
  );
}

function rpcError(error: unknown): RpcError {
  if (error instanceof ZodError) {
    const issues = error.issues
      .map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join(', ');
    return {
      code: 'invalid_request',
      message: issues || 'The request is invalid.',
      retryable: false,
    };
  }
  const appError =
    error instanceof AppError
      ? error
      : new AppError('internal_error', 'Something went wrong. Please try again.');
  const code: RpcError['code'] =
    appError.code === 'unauthorized' || appError.code === 'invalid_passcode'
      ? 'unauthorized'
      : appError.code === 'forbidden'
        ? 'forbidden'
        : appError.code === 'rate_limited'
          ? 'rate_limited'
          : appError.code.includes('conflict') || appError.code.includes('active')
            ? 'conflict'
            : appError.code.includes('missing')
              ? 'not_found'
              : appError.code.includes('unavailable') || appError.code.includes('unsupported')
                ? 'unavailable'
                : 'internal_error';
  return { code, message: appError.safeMessage.slice(0, 300), retryable: appError.retryable };
}

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { CAMERA_FRAME_REQUEST_EVENT, hasLivePreviewCameraAdapter } from '@grace-booth/shared';
import { app, dialog } from 'electron';
import sharp from 'sharp';

import { AdminSessionService } from './auth/admin-sessions.js';
import { CloudCredentialsStore } from './auth/cloud-credentials-store.js';
import { CloudSessionStore } from './auth/cloud-session-store.js';
import { LanCertificateService } from './auth/lan-certificate-service.js';
import { PasscodeService } from './auth/passcode-service.js';
import { E2eDeliveryClient } from './cloud/e2e-delivery-client.js';
import { QrService } from './cloud/qr-service.js';
import { SupabaseDeliveryClient, type DeliveryClient } from './cloud/delivery-client.js';
import { UploadQueue } from './cloud/upload-queue.js';
import { loadRuntimeConfig, resolveCloudDeliveryOptions } from './config.js';
import { DynamicCameraAdapter } from './camera/dynamic-camera-adapter.js';
import { RendererFrameBroker } from './camera/renderer-frame-broker.js';
import { openBoothDatabase } from './database/database.js';
import { LocalRepository } from './database/repositories.js';
import { FrameService } from './frame/frame-service.js';
import { RecentGalleryService } from './gallery/recent-gallery-service.js';
import { HealthService } from './health-service.js';
import { WorkerImageProcessor } from './image/image-worker-client.js';
import { registerIpcHandlers } from './ipc/register-ipc.js';
import { createApplicationLogger } from './logging.js';
import { runNativeSelfTest } from './native-self-test.js';
import { installProtocolHandlers, registerPrivilegedSchemes } from './security/protocols.js';
import { DisplayManager } from './security/display-manager.js';
import { getRendererTarget } from './security/window.js';
import { AdminServerManager } from './server/admin-server-manager.js';
import type { LocalAdminDependencies } from './server/local-admin-server.js';
import { OfflineDeliveryServer } from './server/offline-delivery-server.js';
import { PrintRepository } from './database/print-repository.js';
import { MOCK_PRINTER_NAME, MockPrinterAdapter } from './print/mock-printer-adapter.js';
import { PrintService } from './print/print-service.js';
import { WindowsSpoolerAdapter } from './print/windows-spooler-adapter.js';
import { electronSecretProtection } from './storage/electron-secret-protection.js';
import { MediaService } from './storage/media-service.js';
import { createAppPaths } from './storage/paths.js';
import { PhotoVault } from './storage/photo-vault.js';
import { RetentionService } from './storage/retention-service.js';
import { SecretStore } from './storage/secret-store.js';
import { BoothWorkflow } from './workflow/booth-workflow.js';

registerPrivilegedSchemes();

if (process.platform === 'win32') {
  // Media Foundation cannot start USB HDMI capture cards (e.g. 345f:2109) at 720p or 1080p; DirectShow can.
  const disabled = app.commandLine.getSwitchValue('disable-features');
  app.commandLine.appendSwitch(
    'disable-features',
    [disabled, 'MediaFoundationVideoCapture'].filter(Boolean).join(','),
  );
}

const isNativeSelfTest = process.argv.includes('--native-self-test');
const hasInstanceLock = isNativeSelfTest || app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();

void app
  .whenReady()
  .then(async () => {
    if (!hasInstanceLock) return;
    if (process.argv.includes('--native-self-test')) {
      try {
        const result = await runNativeSelfTest(new URL('./image-worker.js', import.meta.url));
        process.stdout.write(`${JSON.stringify(result)}\n`);
        app.exit(result.ok ? 0 : 1);
      } catch {
        process.stdout.write(`${JSON.stringify({ ok: false, code: 'native_self_test_failed' })}\n`);
        app.exit(1);
      }
      return;
    }
    await startApplication();
  })
  .catch((error: unknown) => {
    console.error('Fatal startup error:', error);
    dialog.showErrorBox(
      'Grace Booth could not start',
      'The booth could not start safely. No photos were deleted. Please contact the operator.',
    );
    app.exit(1);
  });

async function startApplication(): Promise<void> {
  app.setAppUserModelId('org.gracebooth.kiosk');
  if (!app.isPackaged) {
    const candidatePaths = [
      join(process.cwd(), '.env'),
      join(process.cwd(), '..', '.env'),
      join(process.cwd(), '..', '..', '.env'),
      join(app.getAppPath(), '.env'),
      join(app.getAppPath(), '..', '.env'),
      join(app.getAppPath(), '..', '..', '.env'),
    ];
    for (const envPath of candidatePaths) {
      try {
        if (existsSync(envPath)) {
          process.loadEnvFile(envPath);
        }
      } catch {
        // continue
      }
    }
  }
  const config = loadRuntimeConfig(process.env, app.isPackaged);
  const now = (): number => config.now();
  const appPath = app.getAppPath();
  const resourceRoot = app.isPackaged
    ? join(process.resourcesPath, 'resources')
    : join(appPath, 'resources');
  const migrationsDirectory = app.isPackaged
    ? join(process.resourcesPath, 'migrations')
    : join(appPath, 'migrations');
  const paths = createAppPaths(app.getPath('userData'));
  const logger = createApplicationLogger(paths.logs);
  const secrets = new SecretStore(paths.secrets, electronSecretProtection);
  secrets.assertAvailable();
  const vault = new PhotoVault(paths, secrets);
  const database = openBoothDatabase(paths.database, migrationsDirectory);
  const repository = new LocalRepository(database);
  const displayManager = new DisplayManager(
    appPath,
    app.isPackaged,
    process.env.ELECTRON_RENDERER_URL,
    repository,
  );
  const retention = new RetentionService(repository, vault, secrets, paths);
  const recovery = retention.recoverAfterRestart(now());
  const cleanup = retention.cleanupExpired(now());
  logger.info({ recovery, cleanup }, 'local recovery completed');

  const initialSettings = repository.getSettings();
  const initialCameraAdapter = initialSettings.cameraAdapter;
  const initialCameraDeviceId = initialSettings.cameraDeviceId;

  const cameraFrames = new RendererFrameBroker();
  let workflowInstance: BoothWorkflow | null = null;
  const camera = new DynamicCameraAdapter({
    mockOptions: {
      fixtureDirectory: join(resourceRoot, 'mock'),
      delayMs: config.e2e.cameraDelayMs,
      ...(config.e2e.captureFailShot === null
        ? {}
        : { failOnShotNumbers: new Set([config.e2e.captureFailShot]) }),
    },
    nikonOptions: {
      helperScriptPath: join(resourceRoot, 'camera', 'nikon-helper.ps1'),
      tempDirectory: join(paths.root, 'camera-tmp'),
    },
    frameBroker: cameraFrames,
    initialAdapter: config.e2e.enabled ? config.cameraAdapter : initialCameraAdapter,
    initialDeviceId: initialCameraDeviceId,
    onAdapterChanged: (adapter) => {
      workflowInstance?.setCameraPreviewEnabled(hasLivePreviewCameraAdapter(adapter));
    },
  });
  const imageProcessor = new WorkerImageProcessor(new URL('./image-worker.js', import.meta.url));
  const frameService = new FrameService(repository, vault, imageProcessor);
  const cloudSessions = new CloudSessionStore(secrets);
  const cloudCredentials = new CloudCredentialsStore(secrets);
  let sealedCloudCredentials = cloudCredentials.load();
  if (
    !sealedCloudCredentials?.supabasePublishableKey &&
    initialSettings.supabaseUrl &&
    initialSettings.supabasePublishableKey
  ) {
    sealedCloudCredentials = {
      email: sealedCloudCredentials?.email ?? null,
      password: sealedCloudCredentials?.password ?? null,
      supabaseUrl: initialSettings.supabaseUrl,
      supabasePublishableKey: initialSettings.supabasePublishableKey,
    };
    try {
      cloudCredentials.save(sealedCloudCredentials);
      repository.setCloudSettings(initialSettings.supabaseUrl, null, now());
    } catch {
      // Keep reading legacy column if DPAPI write fails
    }
  }
  const cloudOptions = resolveCloudDeliveryOptions(config, {
    supabaseUrl: sealedCloudCredentials?.supabaseUrl ?? initialSettings.supabaseUrl,
    supabasePublishableKey:
      sealedCloudCredentials?.supabasePublishableKey ?? initialSettings.supabasePublishableKey,
  });
  const delivery: DeliveryClient = config.e2e.enabled
    ? new E2eDeliveryClient(config.e2e.uploadFailures, now, config.e2e.deliveryDelays)
    : new SupabaseDeliveryClient(cloudOptions, cloudSessions, logger);
  const uploadQueue = new UploadQueue(repository, vault, secrets, delivery, now);
  uploadQueue.reconcileLocalOnlyUploads();
  const qrService = new QrService();
  const recentGallery = new RecentGalleryService({
    repository,
    vault,
    uploadQueue,
    qrService,
    delivery,
    now,
  });
  const prints = new PrintRepository(database);
  const printerAdapter = config.e2e.enabled
    ? new MockPrinterAdapter({ outputDirectory: join(paths.root, 'e2e-prints') })
    : new WindowsSpoolerAdapter(join(resourceRoot, 'print', 'print-helper.ps1'));
  if (config.e2e.enabled && !app.isPackaged && printerAdapter instanceof MockPrinterAdapter) {
    let cachedSeedAssets: { captureBytes: Buffer; collageBytes: Buffer } | null = null;
    const ensureSeedAssets = async () => {
      if (cachedSeedAssets) return cachedSeedAssets;
      const captureBytes = await sharp({
        create: { width: 400, height: 300, channels: 3, background: { r: 64, g: 128, b: 192 } },
      })
        .jpeg({ quality: 80 })
        .toBuffer();
      const collageBytes = await sharp({
        create: { width: 1200, height: 3600, channels: 3, background: { r: 42, g: 92, b: 148 } },
      })
        .jpeg({ quality: 82 })
        .toBuffer();
      cachedSeedAssets = { captureBytes, collageBytes };
      return cachedSeedAssets;
    };

    (globalThis as { __graceBoothE2e?: unknown }).__graceBoothE2e = {
      printer: printerAdapter,
      addLandscape4rFrame: async (): Promise<string> => {
        const border = Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="3600" height="2400"><rect x="40" y="40" width="3520" height="2320" fill="none" stroke="#0b3d91" stroke-width="80"/></svg>',
        );
        const png = await sharp({
          create: {
            width: 3_600,
            height: 2_400,
            channels: 4,
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          },
        })
          .composite([{ input: border }])
          .png()
          .toBuffer();
        const frame = await frameService.importFrame('Landscape 4R', png);
        workflowInstance?.refreshIdleSnapshot();
        return frame.id;
      },
      seedTestFrames: async (): Promise<{
        primaryId: string;
        secondaryId: string;
        singleShot4rId: string;
      }> => {
        const makeStripPng = async (stroke: string): Promise<Buffer> => {
          const border = Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="3600"><rect x="24" y="24" width="1152" height="3552" fill="none" stroke="${stroke}" stroke-width="48"/></svg>`,
          );
          return sharp({
            create: {
              width: 1_200,
              height: 3_600,
              channels: 4,
              background: { r: 0, g: 0, b: 0, alpha: 0 },
            },
          })
            .composite([{ input: border }])
            .png()
            .toBuffer();
        };
        const [strip1Png, strip2Png, single4rPng] = await Promise.all([
          makeStripPng('#0b3d91'),
          makeStripPng('#8b5e34'),
          sharp({
            create: {
              width: 3_600,
              height: 2_400,
              channels: 4,
              background: { r: 0, g: 0, b: 0, alpha: 0 },
            },
          })
            .png()
            .toBuffer(),
        ]);
        const primary = await frameService.importFrame('Test Strip 1', strip1Png);
        const secondary = await frameService.importFrame('Test Strip 2', strip2Png);
        const singleShot4r = await frameService.importFrame('Single Shot 4R', single4rPng, [
          {
            slotIndex: 1,
            zIndex: 0,
            name: 'Photo 1',
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            rotation: 0,
            layerPlacement: 'behind-frame',
            cropMode: 'crop-to-fill',
          },
        ]);
        workflowInstance?.refreshIdleSnapshot();
        return {
          primaryId: primary.id,
          secondaryId: secondary.id,
          singleShot4rId: singleShot4r.id,
        };
      },
      seedCollageSession: async (createdAt: number): Promise<string> => {
        const assets = await ensureSeedAssets();
        const frameId = repository.getActiveFrame()?.id ?? null;
        const sessionId = randomUUID();
        repository.createSession(sessionId, createdAt, frameId, 3, {
          countdownSeconds: 8,
          reviewMode: 'continuous',
        });
        for (let shotNumber = 1; shotNumber <= 3; shotNumber += 1) {
          repository.transitionSession(sessionId, ['countdown'], 'capturing', {}, createdAt);
          const captureFile = vault.write('pending', assets.captureBytes);
          repository.addCapture(
            {
              id: randomUUID(),
              sessionId,
              kind: 'capture',
              retakeRound: 0,
              shotNumber,
              encryptedPath: captureFile.relativePath,
              width: 400,
              height: 300,
              byteSize: captureFile.byteSize,
              sha256: captureFile.sha256,
              createdAt: createdAt + shotNumber,
            },
            createdAt + shotNumber,
          );
        }
        repository.transitionSession(
          sessionId,
          ['review'],
          'processing',
          { selectedOption: 1 },
          createdAt + 10,
        );
        const jobId = randomUUID();
        const collageFile = vault.write('completed', assets.collageBytes);
        repository.saveCollageAndQueue(
          {
            id: randomUUID(),
            sessionId,
            kind: 'collage',
            retakeRound: 0,
            shotNumber: null,
            encryptedPath: collageFile.relativePath,
            width: 1200,
            height: 3600,
            byteSize: collageFile.byteSize,
            sha256: collageFile.sha256,
            createdAt: createdAt + 20,
          },
          jobId,
          createdAt + 20,
        );
        repository.updateUploadJob(
          jobId,
          'cancelled',
          { leaseOwner: null, leaseUntil: null },
          createdAt + 30,
        );
        repository.transitionSession(
          sessionId,
          ['pending_upload'],
          'final',
          { completedAt: createdAt + 30 },
          createdAt + 30,
        );
        return sessionId;
      },
    };
    const printerSettings = prints.getPrinterSettings();
    if (!printerSettings.printerName) {
      prints.updatePrinterSettings({
        printerName: MOCK_PRINTER_NAME,
        paperRawKind: 127,
        paperName: '102 x 152 mm (4 x 6 in)',
        timeoutSeconds: printerSettings.timeoutSeconds,
        expectedRevision: printerSettings.revision,
      });
    }
  }
  const printService = new PrintService(prints, repository, vault, paths, printerAdapter, {
    now,
    ...(config.e2e.enabled ? { tickMs: 250 } : {}),
  });
  const workflow = new BoothWorkflow(
    repository,
    vault,
    camera,
    frameService,
    imageProcessor,
    uploadQueue,
    qrService,
    {
      captureOverride: config.captureOverride,
      cameraPreviewEnabled: hasLivePreviewCameraAdapter(initialCameraAdapter),
      isDualDisplayActive: () => displayManager.isDualActive(),
      now,
      print: printService,
    },
  );
  workflowInstance = workflow;
  const passcodes = new PasscodeService(repository);
  const adminSessions = new AdminSessionService();
  const certificates = new LanCertificateService(repository, secrets);
  const health = new HealthService(
    camera,
    delivery,
    repository,
    electronSecretProtection,
    now,
    () => printService.getHealth(),
    () => displayManager.getDisplays(),
  );
  const media = new MediaService(repository, vault, imageProcessor);
  installProtocolHandlers(join(appPath, 'out', 'renderer'), media);

  let serverManager: AdminServerManager | null = null;
  const serverDependencies: LocalAdminDependencies = {
    passcodes,
    sessions: adminSessions,
    repository,
    frames: frameService,
    health,
    uploadQueue,
    onNetworkSettingsChanged: () => serverManager?.requestReconfigure(),
    listenerHealth: () =>
      serverManager?.getListenerHealth() ?? {
        loopback: 'unavailable',
        lan: 'disabled',
        code: null,
        message: 'The local admin listener is starting.',
      },
  };
  serverManager = new AdminServerManager(
    serverDependencies,
    repository,
    certificates,
    undefined,
    config.e2e.enabled ? 0 : undefined,
  );
  const offlineDeliveryServer = new OfflineDeliveryServer(
    repository,
    vault,
    secrets,
    config.e2e.enabled ? 0 : initialSettings.lanPort || 4_310,
  );
  uploadQueue.setOfflineDeliveryServer(offlineDeliveryServer);
  await Promise.all([serverManager.start(), offlineDeliveryServer.start()]);
  await workflow.initialize();

  const target = getRendererTarget(app.isPackaged, process.env.ELECTRON_RENDERER_URL);
  const removeIpcHandlers = registerIpcHandlers({
    workflow,
    camera,
    passcodes,
    adminSessions,
    repository,
    frameService,
    certificates,
    health,
    delivery,
    cloudSessions,
    cloudCredentials,
    uploadQueue,
    cameraFrames,
    recentGallery,
    displayManager,
    print: printService,
    logger,
    rendererOrigin: target.origin,
    onNetworkSettingsChanged: () => serverManager.requestReconfigure(),
  });

  void printService.start().catch((error: unknown) => {
    logger.error({ error }, 'print queue failed to start');
  });

  const { captureWindow } = await displayManager.initialize();
  const window = captureWindow;

  cameraFrames.attach((request) => {
    if (!window.isDestroyed()) window.webContents.send(CAMERA_FRAME_REQUEST_EVENT, request);
  });
  window.on('closed', () => cameraFrames.detach());

  const dailyCleanup = setInterval(
    () => {
      const result = retention.cleanupExpired(now());
      logger.info({ result }, 'daily local cleanup completed');
    },
    24 * 60 * 60 * 1_000,
  );
  dailyCleanup.unref();

  let shutdownStarted = false;
  let shutdownComplete = false;
  app.on('before-quit', (event) => {
    if (shutdownComplete) return;
    event.preventDefault();
    if (shutdownStarted) return;
    shutdownStarted = true;
    clearInterval(dailyCleanup);
    removeIpcHandlers();
    displayManager.close();
    void Promise.allSettled([
      printService.stop(),
      workflow.close(),
      serverManager.close(),
      offlineDeliveryServer.close(),
    ]).then(() => {
      database.close();
      shutdownComplete = true;
      app.quit();
    });
  });
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('window-all-closed', () => app.quit());
}

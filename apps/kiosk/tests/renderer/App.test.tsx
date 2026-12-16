// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type {
  AdminHealth,
  AdminSettings,
  BoothSnapshot,
  CameraAdapterKind,
  CameraPreviewFrameEvent,
  CameraResolution,
  FrameSummary,
  GalleryItem,
  GraceBoothBridge,
  RpcResult,
  UploadJobSummary,
} from '@grace-booth/shared';

import { App } from '../../src/renderer/App';
import { computeDisplayedCountdownSeconds } from '../../src/renderer/capture-helpers';
import { DEFAULT_FRAME_LAYOUT, FIXTURE_STRIP_FRAME_URL } from '../../src/renderer/local-fixtures';

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const FRAME_ID = '22222222-2222-4222-8222-222222222222';

function ok<T>(data: T): RpcResult<T> {
  return { ok: true, data };
}

const FRAME = {
  id: FRAME_ID,
  name: 'M.A.T. 42nd Anniversary',
  width: 1200,
  height: 3600,
  byteSize: 44_090,
  mediaUrl: FIXTURE_STRIP_FRAME_URL,
  revision: 1,
  slots: DEFAULT_FRAME_LAYOUT,
} satisfies FrameSummary;

const FRAME_2 = {
  ...FRAME,
  id: '00000000-0000-4000-8000-000000000002',
  name: 'CCF Alabang 42nd Anniversary',
} satisfies FrameSummary;

const SETTINGS: AdminSettings = {
  googleFormsUrl: null,
  recruitmentButtonText: 'Join a ministry',
  localRetentionDays: 60,
  cloudRetentionDays: 30,
  lan: {
    enabled: false,
    bindHost: '127.0.0.1',
    port: 4310,
    tlsConfigured: false,
    certificateFingerprint: null,
  },
  activeFrame: FRAME,
  cameraAdapter: 'webcam',
  cameraDeviceId: null,
  cameraResolution: '1080p',
  webcamAlwaysActive: false,
  supabaseUrl: null,
  supabasePublishableKey: null,
  boothAccountEmail: null,
  boothAccountPassword: null,
  dualDisplay: {
    mode: 'auto',
    swapDisplays: false,
    qrDismissSeconds: 45,
  },
  googlePhotos: {
    connectedEmail: null,
    albumId: null,
    albumTitle: null,
    albumShareUrl: null,
    enabled: false,
  },
  capture: {
    countdownSeconds: 8,
    reviewMode: 'per_shot',
  },
  revision: 1,
};

const HEALTH: AdminHealth = {
  camera: { state: 'healthy', code: null, message: 'Camera ready.', checkedAt: 1 },
  cloud: { state: 'healthy', code: null, message: 'Cloud ready.', checkedAt: 1 },
  database: { state: 'healthy', code: null, message: 'Database ready.', checkedAt: 1 },
  encryption: { state: 'healthy', code: null, message: 'Encryption ready.', checkedAt: 1 },
};

const ATTRACT: BoothSnapshot = {
  screen: 'attract',
  state: null,
  sessionId: null,
  shotNumber: null,
  captureCount: 0,
  countdownEndsAt: null,
  cameraPreviewEnabled: false,
  media: { captureUrls: [], collageUrl: null, qrImageUrl: null },
  controls: {
    canStart: true,
    canAcceptShot: false,
    canRetakeShot: false,
    canRetakeAll: false,
    canAcceptPhotos: false,
    canRetryUpload: false,
    canFinishOffline: false,
    canFinish: false,
  },
  errorCode: null,
  message: null,
};

function sessionSnapshot(patch: Partial<BoothSnapshot> = {}): BoothSnapshot {
  return {
    screen: 'countdown',
    state: 'countdown',
    sessionId: SESSION_ID,
    shotNumber: 1,
    captureCount: 0,
    countdownEndsAt: Date.now() + 5_000,
    cameraPreviewEnabled: false,
    media: { captureUrls: [], collageUrl: null, qrImageUrl: null },
    controls: {
      canStart: false,
      canAcceptShot: false,
      canRetakeShot: false,
      canRetakeAll: false,
      canAcceptPhotos: false,
      canRetryUpload: false,
      canFinishOffline: false,
      canFinish: false,
    },
    errorCode: null,
    message: null,
    ...patch,
  };
}

type BridgeHarness = {
  acceptShotMock: Mock<GraceBoothBridge['booth']['acceptShot']>;
  bootstrapPasscodeMock: Mock<GraceBoothBridge['admin']['bootstrapPasscode']>;
  bridge: GraceBoothBridge;
  cancelSessionMock: Mock<GraceBoothBridge['booth']['cancelSession']>;
  emit: (snapshot: BoothSnapshot) => void;
  emitPreviewFrame: (frame: CameraPreviewFrameEvent) => void;
  getAuthStatusMock: Mock<GraceBoothBridge['admin']['getAuthStatus']>;
  getRecentMock: Mock<GraceBoothBridge['gallery']['getRecent']>;
  restartSessionMock: Mock<GraceBoothBridge['admin']['restartSession']>;
  retakeShotMock: Mock<GraceBoothBridge['booth']['retakeShot']>;
  saveCaptureSettingsMock: Mock<GraceBoothBridge['admin']['saveCaptureSettings']>;
  setCameraPreviewMock: Mock<GraceBoothBridge['booth']['setCameraPreview']>;
  startMock: Mock<GraceBoothBridge['booth']['start']>;
};

function createBridge(
  initial: BoothSnapshot = ATTRACT,
  cameraAdapter: CameraAdapterKind = 'mock',
  cameraDeviceId: string | null = null,
  cameraResolution: CameraResolution = '1080p',
  webcamAlwaysActive = false,
): BridgeHarness {
  let listener: ((snapshot: BoothSnapshot) => void) | null = null;
  let previewFrameListener: ((frame: CameraPreviewFrameEvent) => void) | null = null;
  const setCameraPreviewMock = vi
    .fn<GraceBoothBridge['booth']['setCameraPreview']>()
    .mockResolvedValue(ok({}));
  const startMock = vi.fn<GraceBoothBridge['booth']['start']>().mockResolvedValue(
    ok(
      sessionSnapshot({
        screen: 'countdown',
        state: 'countdown',
        shotNumber: 1,
      }),
    ),
  );
  const restartSessionMock = vi
    .fn<GraceBoothBridge['admin']['restartSession']>()
    .mockResolvedValue(ok(ATTRACT));
  const cancelSessionMock = vi
    .fn<GraceBoothBridge['booth']['cancelSession']>()
    .mockResolvedValue(ok(ATTRACT));
  const getRecentMock = vi.fn<GraceBoothBridge['gallery']['getRecent']>().mockResolvedValue(ok([]));
  const getAuthStatusMock = vi
    .fn<GraceBoothBridge['admin']['getAuthStatus']>()
    .mockResolvedValue(ok({ configured: true, authenticated: false, expiresAt: null }));
  const bootstrapPasscodeMock = vi
    .fn<GraceBoothBridge['admin']['bootstrapPasscode']>()
    .mockResolvedValue(
      ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
    );

  const acceptShotMock = vi
    .fn<GraceBoothBridge['booth']['acceptShot']>()
    .mockResolvedValue(ok(initial));
  const retakeShotMock = vi
    .fn<GraceBoothBridge['booth']['retakeShot']>()
    .mockResolvedValue(ok(initial));
  const saveCaptureSettingsMock = vi
    .fn<GraceBoothBridge['admin']['saveCaptureSettings']>()
    .mockImplementation((input) =>
      Promise.resolve(
        ok({
          ...SETTINGS,
          capture: { countdownSeconds: input.countdownSeconds, reviewMode: input.reviewMode },
          revision: SETTINGS.revision + 1,
        }),
      ),
    );

  const bridge: GraceBoothBridge = {
    booth: {
      getSnapshot: vi.fn().mockResolvedValue(ok(initial)),
      start: startMock,
      acceptShot: acceptShotMock,
      retakeShot: retakeShotMock,
      retakeAll: vi.fn().mockResolvedValue(ok(initial)),
      acceptPhotos: vi.fn<(input: { frameId: string }) => Promise<RpcResult<BoothSnapshot>>>(() =>
        Promise.resolve(ok(initial)),
      ),
      retryUpload: vi.fn().mockResolvedValue(ok(initial)),
      finishOffline: vi.fn().mockResolvedValue(ok(initial)),
      done: vi.fn().mockResolvedValue(ok(initial)),
      cancelSession: cancelSessionMock,
      getCameras: vi.fn().mockResolvedValue(
        ok({
          adapter: cameraAdapter,
          deviceId: cameraDeviceId,
          resolution: cameraResolution,
          alwaysActive: webcamAlwaysActive,
          zoomPercent: 100,
          status: {
            adapter: cameraAdapter,
            state: 'ready' as const,
            code: null,
            operatorMessage: 'Ready',
            capabilities: { stillCapture: true, preview: true },
            checkedAt: 1,
          },
        }),
      ),
      setCamera: vi.fn().mockResolvedValue(
        ok({
          adapter: 'webcam' as const,
          deviceId: null,
          resolution: '1080p' as const,
          alwaysActive: false,
          zoomPercent: 100,
          status: {
            adapter: 'webcam' as const,
            state: 'ready' as const,
            code: null,
            operatorMessage: 'Ready',
            capabilities: { stillCapture: true, preview: true },
            checkedAt: 1,
          },
        }),
      ),
      submitCameraFrame: vi.fn().mockResolvedValue(ok({})),
      setCameraPreview: setCameraPreviewMock,
      subscribe: vi.fn((nextListener: (snapshot: BoothSnapshot) => void) => {
        listener = nextListener;
        return () => {
          listener = null;
        };
      }),
      onCameraFrameRequest: vi.fn().mockReturnValue(() => undefined),
      onCameraPreviewFrame: vi.fn((nextListener: (frame: CameraPreviewFrameEvent) => void) => {
        previewFrameListener = nextListener;
        return () => {
          if (previewFrameListener === nextListener) {
            previewFrameListener = null;
          }
        };
      }),
    },
    qrStation: {
      getState: vi.fn().mockResolvedValue(
        ok({
          status: 'idle' as const,
          sessionId: null,
          collageUrl: null,
          qrImageUrl: null,
          expiresAt: null,
          durationSeconds: 45,
          message: null,
          canRetryUpload: false,
          canFinishOffline: false,
        }),
      ),
      dismiss: vi.fn().mockResolvedValue(
        ok({
          status: 'idle' as const,
          sessionId: null,
          collageUrl: null,
          qrImageUrl: null,
          expiresAt: null,
          durationSeconds: 45,
          message: null,
          canRetryUpload: false,
          canFinishOffline: false,
        }),
      ),
      retryUpload: vi.fn().mockResolvedValue(
        ok({
          status: 'idle' as const,
          sessionId: null,
          collageUrl: null,
          qrImageUrl: null,
          expiresAt: null,
          durationSeconds: 45,
          message: null,
          canRetryUpload: false,
          canFinishOffline: false,
        }),
      ),
      finishOffline: vi.fn().mockResolvedValue(
        ok({
          status: 'idle' as const,
          sessionId: null,
          collageUrl: null,
          qrImageUrl: null,
          expiresAt: null,
          durationSeconds: 45,
          message: null,
          canRetryUpload: false,
          canFinishOffline: false,
        }),
      ),
      subscribe: vi.fn().mockReturnValue(() => undefined),
    },
    print: {
      getHealth: vi.fn().mockResolvedValue(
        ok({
          status: 'unconfigured' as const,
          printerName: null,
          message: 'No printer is set up.',
          queuedCount: 0,
          attentionCount: 0,
          checkedAt: 1,
        }),
      ),
      listJobs: vi.fn().mockResolvedValue(ok([])),
      cancelJob: vi.fn(),
      resolveJob: vi.fn(),
      reprint: vi.fn().mockResolvedValue(ok([])),
      subscribe: vi.fn().mockReturnValue(() => undefined),
    },
    gallery: {
      getRecent: getRecentMock,
      repairCloudPhoto: vi
        .fn()
        .mockResolvedValue(ok({ status: 'repaired' as const, message: 'Cloud copy repaired.' })),
    },
    admin: {
      getAuthStatus: getAuthStatusMock,
      login: vi
        .fn()
        .mockResolvedValue(
          ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
        ),
      logout: vi.fn().mockResolvedValue(ok({})),
      bootstrapPasscode: bootstrapPasscodeMock,
      changePasscode: vi.fn().mockResolvedValue(ok({})),
      getSettings: vi.fn().mockResolvedValue(ok(SETTINGS)),
      saveSettings: vi.fn().mockResolvedValue(ok(SETTINGS)),
      saveCaptureSettings: saveCaptureSettingsMock,
      getDisplays: vi.fn().mockResolvedValue(ok([])),
      swapDisplays: vi.fn().mockResolvedValue(ok([])),
      saveDualDisplaySettings: vi
        .fn()
        .mockResolvedValue(ok({ mode: 'auto', swapDisplays: false, qrDismissSeconds: 45 })),
      getGooglePhotosStatus: vi.fn().mockResolvedValue(
        ok({
          config: {
            connectedEmail: null,
            albumId: null,
            albumTitle: null,
            albumShareUrl: null,
            enabled: false,
          },
          stats: { syncedCount: 0, pendingCount: 0, failedCount: 0, lastSyncedAt: null },
          hasRefreshToken: false,
          hasCredentials: true,
        }),
      ),
      saveGooglePhotosConfig: vi.fn().mockImplementation((cfg) => Promise.resolve(ok(cfg))),
      createGooglePhotosAlbum: vi.fn().mockResolvedValue(
        ok({
          albumId: 'album_created_123',
          albumTitle: 'M.A.T. Photobooth',
          shareUrl: 'https://photos.app.goo.gl/created',
        }),
      ),
      listGooglePhotosAlbums: vi.fn().mockResolvedValue(ok([])),
      resolveGooglePhotosAlbum: vi.fn().mockResolvedValue(
        ok({
          albumId: 'album_123',
          albumTitle: 'Sunday Service',
          shareUrl: 'https://photos.app.goo.gl/xyz',
        }),
      ),
      syncGooglePhotosNow: vi.fn().mockResolvedValue(ok({ processed: 0, succeeded: 0, failed: 0 })),
      testGooglePhotosUpload: vi
        .fn()
        .mockResolvedValue(
          ok({ success: true, message: 'Google Photos album connectivity verified successfully.' }),
        ),
      disconnectGooglePhotos: vi.fn().mockResolvedValue(ok({})),
      listFrames: vi.fn().mockResolvedValue(ok([FRAME])),
      chooseFrame: vi.fn().mockResolvedValue(ok(null)),
      addFrame: vi.fn().mockResolvedValue(ok(null)),
      updateFrameLayout: vi.fn().mockResolvedValue(ok(FRAME)),
      deleteFrame: vi.fn().mockResolvedValue(ok([FRAME])),
      activateFrame: vi.fn().mockResolvedValue(ok(FRAME)),
      moveFrame: vi.fn().mockResolvedValue(ok([FRAME])),
      replaceFrameImage: vi.fn().mockResolvedValue(ok(FRAME)),
      chooseLanCertificate: vi.fn().mockResolvedValue(ok(null)),
      listUploadJobs: vi.fn().mockResolvedValue(ok({ items: [], nextCursor: null })),
      retryUpload: vi.fn(),
      getHealth: vi.fn().mockResolvedValue(ok(HEALTH)),
      restartSession: restartSessionMock,
      connectCloud: vi.fn().mockResolvedValue(ok({ message: 'Connected.' })),
      openExternalUrl: vi.fn().mockResolvedValue(ok({})),
      listPrinters: vi.fn().mockResolvedValue(ok([])),
      getPrinterSettings: vi.fn().mockResolvedValue(
        ok({
          settings: {
            adapter: 'windows' as const,
            printerName: null,
            paperRawKind: null,
            paperName: null,
            timeoutSeconds: 240,
            iccProfileName: null,
            revision: 0,
          },
          capabilities: null,
        }),
      ),
      getPrinterCapabilities: vi.fn(),
      savePrinterSettings: vi.fn(),
      chooseIccProfile: vi.fn(),
      clearIccProfile: vi.fn(),
      printTestPage: vi.fn(),
    },
  };

  return {
    acceptShotMock,
    bootstrapPasscodeMock,
    bridge,
    cancelSessionMock,
    emit: (snapshot: BoothSnapshot) => {
      if (!listener) {
        throw new Error('Booth listener has not been installed');
      }
      listener(snapshot);
    },
    emitPreviewFrame: (frame: CameraPreviewFrameEvent) => {
      previewFrameListener?.(frame);
    },
    getAuthStatusMock,
    getRecentMock,
    restartSessionMock,
    retakeShotMock,
    saveCaptureSettingsMock,
    setCameraPreviewMock,
    startMock,
  };
}

const audioInstances: AudioStub[] = [];

class AudioStub {
  currentTime = 0;
  preload = '';
  load = vi.fn();
  play = vi.fn().mockResolvedValue(undefined);
  constructor() {
    audioInstances.push(this);
  }
}

function cameraStream(width = 1_920, height = 1_080) {
  const track = {
    addEventListener: vi.fn(),
    getSettings: vi.fn(() => ({ width, height })),
    stop: vi.fn(),
  };
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
    track,
  };
}

function stubCamera(getUserMedia: Mock): void {
  vi.stubGlobal('navigator', {
    mediaDevices: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      enumerateDevices: vi.fn(() =>
        Promise.resolve([
          { deviceId: 'sony-uvc', kind: 'videoinput', label: 'Sony ILCE-7M4', groupId: 'g1' },
        ]),
      ),
      getUserMedia,
    },
  });
}

beforeEach(() => {
  audioInstances.length = 0;
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('Audio', AudioStub);
  const assignedStreams = new WeakMap<HTMLMediaElement, MediaProvider | null>();
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    configurable: true,
    get(this: HTMLMediaElement) {
      return assignedStreams.get(this) ?? null;
    },
    set(this: HTMLMediaElement, value: MediaProvider | null) {
      assignedStreams.set(this, value);
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App guest flow', () => {
  it('starts the bridge-driven capture flow and primes local audio', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId('attract-screen');
    await user.click(screen.getByRole('button', { name: /start photo session/i }));

    expect(await screen.findByTestId('capture-screen')).toHaveAttribute('data-phase', 'countdown');
    expect(screen.getByText('Photo 1 of 3')).toBeVisible();
    expect(harness.startMock).toHaveBeenCalledOnce();
  });

  it('starts a webcam session immediately and acquires the configured 720p stream', async () => {
    const stream = cameraStream(1_280, 720);
    const getUserMedia = vi.fn(() => Promise.resolve(stream));
    stubCamera(getUserMedia);
    const harness = createBridge(ATTRACT, 'webcam', 'sony-uvc', '720p');
    harness.startMock.mockResolvedValue(ok(sessionSnapshot({ cameraPreviewEnabled: true })));
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: /start photo session/i }));
    expect(await screen.findByTestId('capture-screen')).toHaveAttribute('data-phase', 'countdown');
    expect(harness.startMock).toHaveBeenCalledOnce();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    const [[constraints]] = getUserMedia.mock.calls as unknown as [[MediaStreamConstraints]];
    const video = constraints.video as MediaTrackConstraints;
    expect(video).toMatchObject({
      deviceId: { exact: 'sony-uvc' },
      width: { ideal: 1_280 },
      height: { ideal: 720 },
    });
    expect(video.width).not.toHaveProperty('min');
    expect(stream.track.stop).not.toHaveBeenCalled();

    act(() => harness.emit(ATTRACT));
    await screen.findByTestId('attract-screen');
    await waitFor(() => expect(stream.track.stop).toHaveBeenCalledOnce());
  });

  it('does not block session start on the native Sony adapter in the renderer', async () => {
    const harness = createBridge(ATTRACT, 'sony');
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');
    await user.click(screen.getByRole('button', { name: /start photo session/i }));

    expect(harness.startMock).toHaveBeenCalledOnce();
  });

  it('keeps an enabled webcam stream warm across guest screens and releases it on unmount', async () => {
    const stream = cameraStream(1_920, 1_080);
    const getUserMedia = vi.fn(() => Promise.resolve(stream));
    stubCamera(getUserMedia);
    const initial = { ...ATTRACT, cameraPreviewEnabled: true };
    const harness = createBridge(initial, 'webcam', 'camera-1', '1080p', true);
    window.graceBooth = harness.bridge;

    const rendered = render(<App />);
    await screen.findByTestId('attract-screen');
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());

    act(() =>
      harness.emit(
        sessionSnapshot({ screen: 'review', state: 'review', cameraPreviewEnabled: true }),
      ),
    );
    await screen.findByTestId('review-screen');
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(stream.track.stop).not.toHaveBeenCalled();

    rendered.unmount();
    expect(stream.track.stop).toHaveBeenCalledOnce();
  });

  it('maps review to exactly the two approved guest decisions', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'review',
          state: 'review',
          captureCount: 3,
          media: {
            captureUrls: ['/mock/photo-1.jpg', '/mock/photo-2.jpg', '/mock/photo-3.jpg'],
            collageUrl: null,
            frame: FRAME,
            frames: [FRAME, FRAME_2],
            qrImageUrl: null,
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: true,
            canAcceptPhotos: true,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: false,
          },
        }),
      ),
    );

    expect(await screen.findByTestId('review-screen')).toBeVisible();
    expect(screen.getByTestId('collage-option-1')).toBeVisible();
    expect(screen.getByTestId('collage-option-2')).toBeVisible();
    expect(screen.getByRole('button', { name: /retake all photos/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /use these photos/i })).toBeVisible();
  });

  it('never renders a final QR until both verified media URLs and final state exist', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'ready',
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: null,
          },
        }),
      ),
    );
    expect(await screen.findByTestId('recovery-interrupted')).toBeVisible();
    expect(screen.queryByAltText(/qr code/i)).not.toBeInTheDocument();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'final',
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: 'grace-booth-media://asset/qr',
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: true,
          },
        }),
      ),
    );
    expect(await screen.findByTestId('final-screen')).toBeVisible();
    expect(screen.getByAltText(/qr code for your private/i)).toHaveAttribute(
      'src',
      'grace-booth-media://asset/qr',
    );
  });

  it('requires an operator login before restarting a camera-error session', async () => {
    const cameraFailure = sessionSnapshot({
      screen: 'recovery',
      state: 'camera_error',
      errorCode: 'camera_unavailable',
    });
    const harness = createBridge(cameraFailure);
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /restart session/i }));
    expect(await screen.findByRole('dialog', { name: /operator restart/i })).toBeVisible();
    await user.type(screen.getByLabelText('Passcode'), 'secure88');
    await user.click(screen.getByRole('button', { name: /restart session/i }));

    await waitFor(() => expect(harness.restartSessionMock).toHaveBeenCalledWith(SESSION_ID));
    expect(await screen.findByTestId('attract-screen')).toBeVisible();
  });

  it('requires the first operator passcode before guest operation', async () => {
    const harness = createBridge();
    harness.getAuthStatusMock.mockResolvedValue(
      ok({ configured: false, authenticated: false, expiresAt: null }),
    );
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole('dialog', { name: /create operator passcode/i })).toBeVisible();
    expect(screen.queryByRole('button', { name: /cancel|close/i })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: /create operator passcode/i })).toBeVisible();
    await user.type(screen.getByLabelText('Passcode'), 'secure88');
    await user.type(screen.getByLabelText('Confirm passcode'), 'secure88');
    await user.click(screen.getByRole('button', { name: /save passcode/i }));

    expect(await screen.findByTestId('attract-screen')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(harness.bootstrapPasscodeMock).toHaveBeenCalledWith('secure88');
  });
});

describe('recent gallery', () => {
  const galleryItem = (sessionId: string): GalleryItem => ({
    sessionId,
    previewUrl: 'data:image/jpeg;base64,cHJldmlldw==',
    detailUrl: 'data:image/jpeg;base64,cHJldmlldw==',
    qrDataUrl: 'data:image/png;base64,cXI=',
    metadata: {
      capturedAt: 1_700_000_000_000,
      photoCount: 3,
      frameName: 'Test Frame',
      uploadStatus: 'uploaded',
      cloudExpiresAt: 1_800_000_000_000,
      printable: false,
    },
  });

  it('opens from the final screen, shows tiles, and closes with ESC without starting a session', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    harness.getRecentMock.mockResolvedValue(
      ok([galleryItem(SESSION_ID), galleryItem('22222222-3333-4333-8333-333333333333')]),
    );
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'final',
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: 'grace-booth-media://asset/qr',
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: true,
          },
        }),
      ),
    );
    await screen.findByTestId('final-screen');

    await user.click(screen.getByRole('button', { name: /recent/i }));
    expect(await screen.findByTestId('recent-gallery')).toBeVisible();
    expect(harness.getRecentMock.mock.calls).toEqual([[]]);
    expect(screen.getByTestId('gallery-item-1')).toBeVisible();
    expect(screen.getByTestId('gallery-item-2')).toBeVisible();
    expect(harness.startMock).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('recent-gallery')).not.toBeInTheDocument());
    expect(harness.startMock).not.toHaveBeenCalled();
  });

  it('clears stale items on reopen and refreshes at local midnight while open', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 10, 28, 23, 59, 55, 0));
      const yesterday = galleryItem(SESSION_ID);
      const today: GalleryItem = {
        ...galleryItem('22222222-3333-4333-8333-333333333333'),
        previewUrl: 'grace-booth-media://asset/today-preview',
        detailUrl: 'grace-booth-media://asset/today-detail',
      };
      let resolveReopen!: (value: RpcResult<GalleryItem[]>) => void;

      const harness = createBridge();
      harness.getRecentMock
        .mockResolvedValueOnce(ok([yesterday]))
        .mockResolvedValueOnce(ok([today]))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveReopen = resolve;
            }),
        );
      window.graceBooth = harness.bridge;
      render(<App />);
      await act(async () => {
        await Promise.resolve();
      });

      fireEvent.click(screen.getByRole('button', { name: /recent photos/i }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByTestId('gallery-item-1')).toBeVisible();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_250);
        await Promise.resolve();
      });
      expect(harness.getRecentMock).toHaveBeenCalledTimes(2);
      expect(
        screen.getByTestId('gallery-item-1').querySelector('.gallery-tile__preview'),
      ).toHaveAttribute('src', today.previewUrl);

      fireEvent.click(screen.getByRole('button', { name: /close recent photos/i }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1_000 + 1_000);
      });
      expect(harness.getRecentMock).toHaveBeenCalledTimes(2);

      fireEvent.click(screen.getByRole('button', { name: /recent photos/i }));
      expect(screen.getByRole('status')).toHaveTextContent(/loading recent photos/i);
      expect(screen.queryByTestId('gallery-item-1')).not.toBeInTheDocument();

      resolveReopen(ok([today]));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByTestId('gallery-item-1')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('guest ESC cancellation', () => {
  it('ignores a single ESC and cancels only on a second ESC inside the arm window', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() => harness.emit(sessionSnapshot()));
    expect(await screen.findByTestId('capture-screen')).toBeVisible();

    await user.keyboard('{Escape}');
    expect(screen.getByTestId('cancel-hint')).toBeVisible();
    expect(harness.cancelSessionMock).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(harness.cancelSessionMock).toHaveBeenCalledOnce());
    expect(await screen.findByTestId('attract-screen')).toBeVisible();
  });

  it('auto-disarms the hint so a later ESC does not cancel', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() => harness.emit(sessionSnapshot()));
    await screen.findByTestId('capture-screen');

    await user.keyboard('{Escape}');
    expect(screen.getByTestId('cancel-hint')).toBeVisible();

    await act(() => new Promise((resolve) => setTimeout(resolve, 2_300)));
    expect(screen.queryByTestId('cancel-hint')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByTestId('cancel-hint')).toBeVisible();
    expect(harness.cancelSessionMock).not.toHaveBeenCalled();
  }, 10_000);

  it('lets an open dialog keep ESC for itself instead of cancelling the session', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() => harness.emit(sessionSnapshot()));
    await screen.findByTestId('capture-screen');

    // Opens the operator login dialog on top of the live session.
    await user.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
    expect(await screen.findByRole('dialog', { name: /operator access/i })).toBeVisible();

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /operator access/i })).not.toBeInTheDocument(),
    );
    expect(harness.cancelSessionMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('cancel-hint')).not.toBeInTheDocument();

    // ESC now targets the session again.
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('cancel-hint')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(harness.cancelSessionMock).toHaveBeenCalledOnce());
  });

  it('cancels on double-ESC during shot_review and ignores a single ESC', async () => {
    const shotReviewSnapshot = sessionSnapshot({
      screen: 'shot_review',
      state: 'shot_review',
      shotNumber: 2,
      captureCount: 1,
      requiredShotCount: 4,
      countdownEndsAt: null,
      media: {
        captureUrls: ['/mock/photo-1.jpg', '/mock/photo-2.jpg'],
        collageUrl: null,
        qrImageUrl: null,
      },
      controls: {
        canStart: false,
        canAcceptShot: true,
        canRetakeShot: true,
        canRetakeAll: false,
        canAcceptPhotos: false,
        canRetryUpload: false,
        canFinishOffline: false,
        canFinish: false,
      },
    });
    const harness = createBridge(shotReviewSnapshot);
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('shot-review-screen');

    await user.keyboard('{Escape}');
    expect(screen.getByTestId('cancel-hint')).toBeVisible();
    expect(harness.cancelSessionMock).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(harness.cancelSessionMock).toHaveBeenCalledOnce());
  });
});

describe('countdown calculation and per-shot review flow', () => {
  it('computes 12s and 30s countdowns without clamping to 8s while bounding clock skew', () => {
    const now = 1_000_000;
    expect(computeDisplayedCountdownSeconds(now + 12_000, 12, now)).toBe(12);
    expect(computeDisplayedCountdownSeconds(now + 30_000, 30, now)).toBe(30);
    expect(computeDisplayedCountdownSeconds(now + 12_600, 12, now)).toBe(12);
    expect(computeDisplayedCountdownSeconds(now + 11_400, null, now)).toBe(12);
    expect(computeDisplayedCountdownSeconds(now - 500, 8, now)).toBe(1);
    expect(computeDisplayedCountdownSeconds(null, null, now)).toBe(8);
  });

  it('renders configured 12s and 30s countdowns in the live capture screen', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() =>
      harness.emit(
        sessionSnapshot({
          countdownEndsAt: Date.now() + 11_800,
          countdownTotalSeconds: 12,
        }),
      ),
    );
    expect(await screen.findByTestId('countdown-value')).toHaveTextContent('12');

    act(() =>
      harness.emit(
        sessionSnapshot({
          countdownEndsAt: Date.now() + 29_800,
          countdownTotalSeconds: 30,
        }),
      ),
    );
    expect(await screen.findByTestId('countdown-value')).toHaveTextContent('30');
  });

  it('invokes acceptShot and retakeShot with the active shot number and arms audio idempotently', async () => {
    const shotTwoReview = sessionSnapshot({
      screen: 'shot_review',
      state: 'shot_review',
      shotNumber: 2,
      captureCount: 1,
      requiredShotCount: 4,
      countdownEndsAt: null,
      media: {
        captureUrls: ['/mock/photo-1.jpg', '/mock/photo-2.jpg'],
        collageUrl: null,
        qrImageUrl: null,
      },
      controls: {
        canStart: false,
        canAcceptShot: true,
        canRetakeShot: true,
        canRetakeAll: false,
        canAcceptPhotos: false,
        canRetryUpload: false,
        canFinishOffline: false,
        canFinish: false,
      },
    });
    const harness = createBridge(shotTwoReview);
    harness.retakeShotMock.mockResolvedValue(ok(shotTwoReview));
    harness.acceptShotMock.mockResolvedValue(
      ok(
        sessionSnapshot({
          screen: 'countdown',
          state: 'countdown',
          shotNumber: 3,
          captureCount: 2,
          requiredShotCount: 4,
          countdownEndsAt: Date.now() + 8_000,
          countdownTotalSeconds: 8,
        }),
      ),
    );
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('shot-review-screen');

    expect(audioInstances).toHaveLength(0);

    await user.click(screen.getByTestId('shot-review-retake'));
    await waitFor(() => expect(harness.retakeShotMock).toHaveBeenCalledWith(2));
    expect(audioInstances).toHaveLength(2);
    expect(audioInstances[0]?.load).toHaveBeenCalledOnce();
    expect(audioInstances[1]?.load).toHaveBeenCalledOnce();

    await user.click(screen.getByTestId('shot-review-continue'));
    await waitFor(() => expect(harness.acceptShotMock).toHaveBeenCalledWith(2));
    expect(audioInstances).toHaveLength(2);
    expect(audioInstances[0]?.load).toHaveBeenCalledOnce();
    expect(audioInstances[1]?.load).toHaveBeenCalledOnce();
    expect(await screen.findByTestId('capture-screen')).toHaveAttribute('data-phase', 'countdown');
  });

  it('keeps the webcam stream alive and the video element mounted through shot_review', async () => {
    const stream = cameraStream(1_280, 720);
    const getUserMedia = vi.fn(() => Promise.resolve(stream));
    stubCamera(getUserMedia);
    const harness = createBridge(ATTRACT, 'webcam', 'sony-uvc', '720p');
    harness.startMock.mockResolvedValue(
      ok(
        sessionSnapshot({
          cameraPreviewEnabled: true,
          shotNumber: 1,
          captureCount: 0,
          requiredShotCount: 4,
          countdownEndsAt: Date.now() + 8_000,
          countdownTotalSeconds: 8,
        }),
      ),
    );
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: /start photo session/i }));
    await screen.findByTestId('capture-screen');
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
    const initialVideo = screen.getByTestId('viewfinder-live');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'shot_review',
          state: 'shot_review',
          shotNumber: 1,
          captureCount: 0,
          requiredShotCount: 4,
          countdownEndsAt: null,
          cameraPreviewEnabled: true,
          media: { captureUrls: ['/mock/photo-1.jpg'], collageUrl: null, qrImageUrl: null },
          controls: {
            canStart: false,
            canAcceptShot: true,
            canRetakeShot: true,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: false,
          },
        }),
      ),
    );
    await screen.findByTestId('shot-review-screen');
    expect(screen.getByTestId('viewfinder-live')).toBe(initialVideo);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(stream.track.stop).not.toHaveBeenCalled();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'countdown',
          state: 'countdown',
          shotNumber: 2,
          captureCount: 1,
          requiredShotCount: 4,
          countdownEndsAt: Date.now() + 8_000,
          countdownTotalSeconds: 8,
          cameraPreviewEnabled: true,
        }),
      ),
    );
    await screen.findByTestId('capture-screen');
    expect(screen.getByTestId('viewfinder-live')).toBe(initialVideo);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(stream.track.stop).not.toHaveBeenCalled();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'review',
          state: 'review',
          shotNumber: null,
          captureCount: 4,
          requiredShotCount: 4,
          cameraPreviewEnabled: true,
        }),
      ),
    );
    await screen.findByTestId('review-screen');
    await waitFor(() => expect(stream.track.stop).toHaveBeenCalledOnce());
  });

  it('activates Nikon live preview on countdown, pauses during shot_review, and resumes on the next countdown', async () => {
    const getUserMedia = vi.fn();
    stubCamera(getUserMedia);
    const harness = createBridge(ATTRACT, 'nikon', null, '1080p');
    harness.startMock.mockResolvedValue(
      ok(
        sessionSnapshot({
          screen: 'countdown',
          state: 'countdown',
          shotNumber: 1,
          captureCount: 0,
          requiredShotCount: 4,
          countdownEndsAt: Date.now() + 8_000,
          countdownTotalSeconds: 8,
          cameraPreviewEnabled: true,
        }),
      ),
    );
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');
    expect(harness.setCameraPreviewMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /start photo session/i }));
    await screen.findByTestId('capture-screen');
    await waitFor(() =>
      expect(harness.setCameraPreviewMock).toHaveBeenNthCalledWith(1, true, 'nikon'),
    );
    expect(screen.getByText('Getting camera ready…')).toBeVisible();
    expect(getUserMedia).not.toHaveBeenCalled();

    act(() => harness.emitPreviewFrame({ jpegBase64: '/9j/SHOT1', width: 640, height: 424 }));
    const firstFrame = await screen.findByTestId('viewfinder-live');
    expect(firstFrame.tagName).toBe('IMG');
    expect(firstFrame).toHaveAttribute('src', 'data:image/jpeg;base64,/9j/SHOT1');
    expect(screen.queryByText('Getting camera ready…')).not.toBeInTheDocument();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'capturing',
          state: 'capturing',
          shotNumber: 1,
          captureCount: 0,
          requiredShotCount: 4,
          countdownEndsAt: null,
          cameraPreviewEnabled: true,
        }),
      ),
    );
    expect(await screen.findByTestId('capture-screen')).toHaveAttribute('data-phase', 'capturing');
    expect(harness.setCameraPreviewMock).toHaveBeenCalledTimes(1);

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'shot_review',
          state: 'shot_review',
          shotNumber: 1,
          captureCount: 0,
          requiredShotCount: 4,
          countdownEndsAt: null,
          cameraPreviewEnabled: true,
          media: { captureUrls: ['/mock/photo-1.jpg'], collageUrl: null, qrImageUrl: null },
          controls: {
            canStart: false,
            canAcceptShot: true,
            canRetakeShot: true,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: false,
          },
        }),
      ),
    );
    await screen.findByTestId('shot-review-screen');
    await waitFor(() =>
      expect(harness.setCameraPreviewMock).toHaveBeenNthCalledWith(2, false, 'nikon'),
    );
    expect(screen.queryByTestId('viewfinder-live')).not.toBeInTheDocument();
    expect(screen.queryByText('Getting camera ready…')).not.toBeInTheDocument();
    expect(screen.getByTestId('shot-review-image')).toHaveAttribute('src', '/mock/photo-1.jpg');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'countdown',
          state: 'countdown',
          shotNumber: 2,
          captureCount: 1,
          requiredShotCount: 4,
          countdownEndsAt: Date.now() + 8_000,
          countdownTotalSeconds: 8,
          cameraPreviewEnabled: true,
          media: { captureUrls: ['/mock/photo-1.jpg'], collageUrl: null, qrImageUrl: null },
        }),
      ),
    );
    await screen.findByTestId('capture-screen');
    await waitFor(() =>
      expect(harness.setCameraPreviewMock).toHaveBeenNthCalledWith(3, true, 'nikon'),
    );
    expect(screen.getByText('Getting camera ready…')).toBeVisible();

    act(() => harness.emitPreviewFrame({ jpegBase64: '/9j/SHOT2', width: 640, height: 424 }));
    const secondFrame = await screen.findByTestId('viewfinder-live');
    expect(secondFrame).toHaveAttribute('src', 'data:image/jpeg;base64,/9j/SHOT2');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'review',
          state: 'review',
          shotNumber: null,
          captureCount: 4,
          requiredShotCount: 4,
          cameraPreviewEnabled: true,
        }),
      ),
    );
    await screen.findByTestId('review-screen');
    await waitFor(() =>
      expect(harness.setCameraPreviewMock).toHaveBeenNthCalledWith(4, false, 'nikon'),
    );
    expect(harness.setCameraPreviewMock).toHaveBeenCalledTimes(4);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('saves admin capture settings through the bridge and jumps to Frame Editor', async () => {
    const harness = createBridge();
    harness.getAuthStatusMock.mockResolvedValue(
      ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
    );
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    await screen.findByTestId('frame-editor');

    await user.click(screen.getByRole('button', { name: /settings/i }));
    await screen.findByTestId('admin-settings');
    await user.click(screen.getByRole('link', { name: 'Capture' }));

    fireEvent.change(screen.getByTestId('capture-countdown-seconds'), { target: { value: '15' } });
    await user.click(screen.getByTestId('capture-review-mode'));
    await user.click(await screen.findByRole('option', { name: 'Continuous shooting' }));
    await user.click(screen.getByTestId('save-capture-settings'));

    await waitFor(() =>
      expect(harness.saveCaptureSettingsMock).toHaveBeenCalledWith({
        countdownSeconds: 15,
        reviewMode: 'continuous',
        expectedRevision: SETTINGS.revision,
      }),
    );
    expect(await screen.findByText('Capture settings saved.')).toBeVisible();

    await user.click(screen.getByTestId('open-frame-editor-from-capture'));
    expect(await screen.findByTestId('frame-editor')).toBeVisible();
  });

  it('hides the corner printer indicator during capture and shot review so it never blocks shot controls', async () => {
    const harness = createBridge();
    harness.bridge.print.getHealth = vi.fn().mockResolvedValue(
      ok({
        status: 'offline' as const,
        printerName: 'EPSON L805',
        message: 'Printer is offline.',
        queuedCount: 0,
        attentionCount: 0,
        checkedAt: 1,
      }),
    );
    window.graceBooth = harness.bridge;
    render(<App />);
    await screen.findByTestId('attract-screen');
    expect(await screen.findByTestId('printer-indicator')).toBeVisible();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'shot_review',
          state: 'shot_review',
          shotNumber: 1,
          captureCount: 0,
          media: { captureUrls: ['/mock/photo-1.jpg'], collageUrl: null, qrImageUrl: null },
          controls: {
            canStart: false,
            canAcceptShot: true,
            canRetakeShot: true,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: false,
          },
        }),
      ),
    );
    await screen.findByTestId('shot-review-screen');
    expect(screen.queryByTestId('printer-indicator')).not.toBeInTheDocument();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'review',
          state: 'review',
          shotNumber: null,
          captureCount: 3,
          media: {
            captureUrls: ['/mock/photo-1.jpg', '/mock/photo-2.jpg', '/mock/photo-3.jpg'],
            collageUrl: null,
            qrImageUrl: null,
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: true,
            canAcceptPhotos: true,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: false,
          },
        }),
      ),
    );
    await screen.findByTestId('review-screen');
    expect(screen.getByTestId('printer-indicator')).toBeVisible();
  });

  it('applies dark dialog tone on studio screens and light tone on light guest screens', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    expect(await screen.findByRole('dialog', { name: /operator access/i })).toHaveAttribute(
      'data-tone',
      'light',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    for (const darkSnapshot of [
      sessionSnapshot({ screen: 'countdown', state: 'countdown' }),
      sessionSnapshot({ screen: 'review', state: 'review' }),
      sessionSnapshot({ screen: 'processing', state: 'processing' }),
      sessionSnapshot({
        screen: 'recovery',
        state: 'camera_error',
        errorCode: 'camera_unavailable',
      }),
    ]) {
      act(() => harness.emit(darkSnapshot));
      await user.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
      expect(await screen.findByRole('dialog', { name: /operator access/i })).toHaveAttribute(
        'data-tone',
        'dark',
      );
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'final',
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: 'grace-booth-media://asset/qr',
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: true,
          },
        }),
      ),
    );
    await screen.findByTestId('final-screen');
    await user.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
    expect(await screen.findByRole('dialog', { name: /operator access/i })).toHaveAttribute(
      'data-tone',
      'light',
    );
  });

  it('shows AttractScreen camera message from snapshot only when canStart is false', async () => {
    const harness = createBridge({
      ...ATTRACT,
      controls: { ...ATTRACT.controls, canStart: false },
      message: 'Camera is warming up.',
    });
    window.graceBooth = harness.bridge;
    render(<App />);
    await screen.findByTestId('attract-screen');
    expect(screen.getByRole('alert')).toHaveTextContent('Camera is warming up.');

    act(() =>
      harness.emit({
        ...ATTRACT,
        controls: { ...ATTRACT.controls, canStart: true },
        message: 'Camera is warming up.',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('shows local Wi-Fi delivery copy on FinalQrScreen after finishing offline', async () => {
    const uploadFailed = sessionSnapshot({
      screen: 'recovery',
      state: 'upload_failed',
      errorCode: 'upload_failed',
      controls: {
        canStart: false,
        canAcceptShot: false,
        canRetakeShot: false,
        canRetakeAll: false,
        canAcceptPhotos: false,
        canRetryUpload: true,
        canFinishOffline: true,
        canFinish: false,
      },
    });
    const offlineFinal = sessionSnapshot({
      screen: 'final',
      state: 'final',
      deliveryMode: 'offline',
      media: {
        captureUrls: [],
        collageUrl: 'grace-booth-media://asset/collage',
        qrImageUrl: 'grace-booth-media://asset/qr',
      },
      controls: {
        canStart: false,
        canAcceptShot: false,
        canRetakeShot: false,
        canRetakeAll: false,
        canAcceptPhotos: false,
        canRetryUpload: false,
        canFinishOffline: false,
        canFinish: true,
      },
    });
    const harness = createBridge(uploadFailed);
    harness.bridge.booth.finishOffline = vi.fn().mockImplementation(() => {
      harness.emit(offlineFinal);
      return Promise.resolve(ok(offlineFinal));
    });
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /finish offline/i }));
    expect(await screen.findByTestId('final-screen')).toBeVisible();
    fireEvent.load(screen.getByAltText(/QR code for your private photo download/i));
    expect(screen.getByText('Local Wi-Fi')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Save on this network' })).toBeVisible();
    expect(screen.getByText('Connect your phone to the booth Wi-Fi, then scan')).toBeVisible();
  });

  it('wires repairCloudPhoto in the operator gallery and refreshes items', async () => {
    const unavailableItem: GalleryItem = {
      sessionId: SESSION_ID,
      previewUrl: 'data:image/jpeg;base64,cHJldmlldw==',
      detailUrl: 'data:image/jpeg;base64,cHJldmlldw==',
      qrDataUrl: null,
      metadata: {
        capturedAt: 1_700_000_000_000,
        photoCount: 3,
        frameName: 'Test Frame',
        uploadStatus: 'unavailable',
        cloudExpiresAt: 1_800_000_000_000,
        printable: false,
      },
    };
    const repairedItem: GalleryItem = {
      ...unavailableItem,
      qrDataUrl: 'data:image/png;base64,cXI=',
      metadata: { ...unavailableItem.metadata, uploadStatus: 'uploaded' },
    };

    const harness = createBridge();
    harness.getAuthStatusMock.mockResolvedValue(
      ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
    );
    harness.getRecentMock
      .mockResolvedValueOnce(ok([unavailableItem]))
      .mockResolvedValueOnce(ok([repairedItem]));
    const repairMock = vi
      .fn<GraceBoothBridge['gallery']['repairCloudPhoto']>()
      .mockResolvedValue(ok({ status: 'repaired', message: 'Cloud copy repaired.' }));
    harness.bridge.gallery.repairCloudPhoto = repairMock;
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    await screen.findByTestId('frame-editor');
    await user.click(screen.getByRole('button', { name: 'Recent photos' }));

    const repairButton = await screen.findByRole('button', { name: /repair cloud copy/i });
    await user.click(repairButton);

    await waitFor(() => expect(repairMock).toHaveBeenCalledWith(SESSION_ID));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /repair cloud copy/i })).not.toBeInTheDocument(),
    );
    expect(harness.getRecentMock.mock.calls).toEqual([[], [{ refresh: true }]]);
  });

  it('paginates operator upload jobs and bypasses availability cache on Refresh', async () => {
    const failedSessionId = '33333333-3333-4333-8333-333333333333';
    const failedJobId = '44444444-4444-4444-8444-444444444444';
    const failedItem: GalleryItem = {
      sessionId: failedSessionId,
      previewUrl: 'grace-booth-media://thumb/collage-failed',
      detailUrl: 'grace-booth-media://asset/collage-failed',
      qrDataUrl: null,
      metadata: {
        capturedAt: 1_700_000_000_000,
        photoCount: 3,
        frameName: 'Test Frame',
        uploadStatus: 'failed',
        cloudExpiresAt: null,
        printable: false,
      },
    };
    const refreshedItem: GalleryItem = {
      ...failedItem,
      qrDataUrl: 'data:image/png;base64,cXI=',
      metadata: { ...failedItem.metadata, uploadStatus: 'uploaded' },
    };
    const page1Jobs: UploadJobSummary[] = Array.from({ length: 100 }, (_, index) => ({
      id: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
      sessionId: `${String(index + 1).padStart(8, '0')}-1111-4111-8111-000000000000`,
      state: 'succeeded',
      attemptCount: 1,
      automaticRetryIndex: 0,
      nextAttemptAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      previewUrl: null,
      capturedAt: null,
      frameName: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    }));
    const failedJob: UploadJobSummary = {
      id: failedJobId,
      sessionId: failedSessionId,
      state: 'failed',
      attemptCount: 3,
      automaticRetryIndex: 3,
      nextAttemptAt: null,
      lastErrorCode: 'upload_failed',
      lastErrorMessage: 'Upload failed.',
      previewUrl: null,
      capturedAt: null,
      frameName: null,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    };

    const harness = createBridge();
    harness.getAuthStatusMock.mockResolvedValue(
      ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
    );
    const listJobsMock = vi
      .fn<GraceBoothBridge['admin']['listUploadJobs']>()
      .mockImplementation((input) =>
        Promise.resolve(
          input?.cursor === 'cursor-2'
            ? ok({ items: [failedJob], nextCursor: null })
            : ok({ items: page1Jobs, nextCursor: 'cursor-2' }),
        ),
      );
    const retryUploadMock = vi
      .fn<GraceBoothBridge['admin']['retryUpload']>()
      .mockResolvedValue(ok({ ...failedJob, state: 'queued' }));
    harness.bridge.admin.listUploadJobs = listJobsMock;
    harness.bridge.admin.retryUpload = retryUploadMock;
    harness.getRecentMock
      .mockResolvedValueOnce(ok([failedItem]))
      .mockResolvedValueOnce(ok([refreshedItem]));

    window.graceBooth = harness.bridge;
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    await screen.findByTestId('frame-editor');
    await user.click(screen.getByRole('button', { name: 'Recent photos' }));

    expect(await screen.findByTestId('gallery-item-1')).toBeVisible();
    await waitFor(() =>
      expect(listJobsMock).toHaveBeenCalledWith({ limit: 100, cursor: 'cursor-2' }),
    );

    const retryButton = await screen.findByRole('button', { name: /retry upload/i });
    await user.click(retryButton);
    expect(retryUploadMock).toHaveBeenCalledWith(failedJobId);

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(harness.getRecentMock).toHaveBeenLastCalledWith({ refresh: true }));
    expect(harness.getRecentMock.mock.calls).toEqual([[], [{ refresh: true }]]);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /retry upload/i })).not.toBeInTheDocument(),
    );
  });

  it('displays live session print status across processing, final, and upload recovery screens', async () => {
    const harness = createBridge();
    window.graceBooth = harness.bridge;
    render(<App />);
    await screen.findByTestId('attract-screen');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'processing',
          state: 'processing',
          captureCount: 3,
          printStatus: {
            phase: 'preparing',
            origin: 'session',
            pendingCopies: 2,
            totalCopies: 2,
          },
        }),
      ),
    );
    await screen.findByTestId('processing-screen');
    const processingStatus = screen.getByTestId('session-print-status');
    expect(processingStatus).toHaveAttribute('data-print-phase', 'preparing');
    expect(processingStatus).toHaveAttribute('data-tone', 'dark');
    expect(processingStatus).not.toHaveAttribute('role');
    expect(processingStatus).toHaveTextContent('Preparing 2 copies');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'final',
          captureCount: 3,
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: 'grace-booth-media://asset/qr',
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: true,
          },
          printStatus: {
            phase: 'printing',
            origin: 'session',
            stage: 'active',
            printedCopies: 0,
            remainingCopies: 2,
            totalCopies: 2,
          },
        }),
      ),
    );
    await screen.findByTestId('final-screen');
    const printingStatus = screen.getByTestId('session-print-status');
    expect(printingStatus).toHaveAttribute('data-print-phase', 'printing');
    expect(printingStatus).toHaveAttribute('data-tone', 'light');
    expect(printingStatus).toHaveAttribute('role', 'status');
    expect(printingStatus).toHaveTextContent('Printing copy 1 of 2…');

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'final',
          captureCount: 3,
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: 'grace-booth-media://asset/qr',
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: true,
          },
          printStatus: {
            phase: 'completed',
            origin: 'session',
            totalCopies: 2,
            completedAt: 5_000,
          },
        }),
      ),
    );
    expect(screen.getByTestId('session-print-status')).toHaveAttribute(
      'data-print-phase',
      'completed',
    );
    expect(screen.getByTestId('session-print-status')).toHaveTextContent(
      'Print finished · 2 copies',
    );

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'final',
          state: 'final',
          captureCount: 3,
          media: {
            captureUrls: [],
            collageUrl: 'grace-booth-media://asset/collage',
            qrImageUrl: 'grace-booth-media://asset/qr',
          },
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: false,
            canFinishOffline: false,
            canFinish: true,
          },
          printStatus: null,
        }),
      ),
    );
    expect(screen.queryByTestId('session-print-status')).not.toBeInTheDocument();

    act(() =>
      harness.emit(
        sessionSnapshot({
          screen: 'recovery',
          state: 'upload_failed',
          errorCode: 'upload_failed',
          controls: {
            canStart: false,
            canAcceptShot: false,
            canRetakeShot: false,
            canRetakeAll: false,
            canAcceptPhotos: false,
            canRetryUpload: true,
            canFinishOffline: true,
            canFinish: false,
          },
          printStatus: {
            phase: 'completed',
            origin: 'session',
            totalCopies: 1,
            completedAt: 6_000,
          },
        }),
      ),
    );
    await screen.findByTestId('recovery-upload');
    const recoveryPrintStatus = screen.getByTestId('session-print-status');
    expect(recoveryPrintStatus).toHaveAttribute('data-print-phase', 'completed');
    expect(recoveryPrintStatus).not.toHaveAttribute('role');
    expect(recoveryPrintStatus).toHaveTextContent('Print finished');
  });

  it('handles an empty frame library across Attract, Frame Editor, and Admin Settings', async () => {
    const emptySnapshot: BoothSnapshot = {
      ...ATTRACT,
      controls: { ...ATTRACT.controls, canStart: false },
      message: 'No photo frames are configured yet. Open Admin -> Frame Editor to add a frame.',
    };
    const harness = createBridge(emptySnapshot);
    harness.getAuthStatusMock.mockResolvedValue(
      ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
    );
    harness.bridge.admin.getSettings = vi
      .fn()
      .mockResolvedValue(ok({ ...SETTINGS, activeFrame: null, frames: [] }));
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId('attract-screen');
    expect(screen.getByRole('button', { name: /start photo session/i })).toBeDisabled();
    expect(screen.getByText('No frame configured yet.')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No photo frames are configured yet. Open Admin -> Frame Editor to add a frame.',
    );

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    await screen.findByTestId('frame-editor');
    expect(screen.getByText(/add a frame to begin configuring/i)).toBeVisible();

    await user.click(screen.getByRole('button', { name: /settings & health/i }));
    await screen.findByTestId('admin-settings');
    expect(screen.getByText(/none configured/i)).toBeVisible();
    expect(screen.getByTestId('capture-active-frame')).toHaveTextContent(
      'No active frame configured',
    );
  });

  it('opens Frame Editor on the active frame when clicking Active frame in Overview', async () => {
    const harness = createBridge();
    harness.getAuthStatusMock.mockResolvedValue(
      ok({ configured: true, authenticated: true, expiresAt: Date.now() + 60_000 }),
    );
    harness.bridge.admin.getSettings = vi.fn().mockResolvedValue(
      ok({
        ...SETTINGS,
        activeFrame: FRAME_2,
        frames: [FRAME, FRAME_2],
      }),
    );
    window.graceBooth = harness.bridge;
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId('attract-screen');

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    await screen.findByTestId('frame-editor');

    await user.click(screen.getByRole('button', { name: /settings & health/i }));
    await screen.findByTestId('admin-settings');

    await user.click(screen.getByRole('button', { name: /active frame/i }));
    await screen.findByTestId('frame-editor');

    expect(screen.getByTestId('frame-item-2')).toHaveAttribute('aria-pressed', 'true');
  });
});

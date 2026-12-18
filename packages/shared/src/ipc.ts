import { z } from 'zod';
import {
  CameraAdapterKindSchema,
  CameraConfigSchema,
  CameraResolutionSchema,
  CameraZoomPercentSchema,
  type CameraAdapterKind,
  type CameraConfig,
  type CameraResolution,
} from './camera.js';
import { SaveCaptureSettingsInputSchema, type SaveCaptureSettingsInput } from './capture.js';
import {
  AdminAuthStatusSchema,
  AdminHealthSchema,
  AdminSettingsSchema,
  BoothSnapshotSchema,
  DisplayInfoSchema,
  DualDisplaySettingsSchema,
  EmptyResponseSchema,
  FrameLayoutSchema,
  FrameImportCandidateSchema,
  FrameSummarySchema,
  GalleryItemSchema,
  GalleryCloudRepairResultSchema,
  MAX_FRAME_SLOTS,
  MIN_FRAME_SLOTS,
  OpaqueIdSchema,
  OptionalGoogleFormsUrlSchema,
  RecruitmentButtonTextSchema,
  GooglePhotosConfigSchema,
  GooglePhotosStatusSchema,
  QrStationStateSchema,
  UploadJobSummarySchema,
  rpcResultSchema,
  type AdminAuthStatus,
  type AdminHealth,
  type AdminSettings,
  type BoothSnapshot,
  type DisplayInfo,
  type DualDisplaySettings,
  type EmptyResponse,
  type FrameLayout,
  type FrameImportCandidate,
  type FrameSummary,
  type GalleryItem,
  type GalleryCloudRepairResult,
  type GooglePhotosConfig,
  type GooglePhotosStatus,
  type QrStationState,
  type RpcResult,
  type UploadJobSummary,
} from './domain.js';
import {
  PrintCopiesSchema,
  PrinterCapabilitiesSchema,
  PrinterHealthSchema,
  PrinterSettingsSchema,
  PrinterSummarySchema,
  PrintJobSummarySchema,
  SessionPrintRequestSchema,
  type PrinterCapabilities,
  type PrinterHealth,
  type PrinterSettings,
  type PrinterSummary,
  type PrintJobSummary,
  type SessionPrintRequest,
} from './print.js';

export const EmptyRequestSchema = z.object({}).strict();
export const PasscodeSchema = z.string().min(8).max(64);

const SuccessMessageSchema = z.object({ message: z.string().max(300) }).strict();

/** A 20 MiB JPEG ceiling expressed as base64 characters, well below the 50 MiB capture limit. */
export const MAX_CAMERA_FRAME_BASE64_LENGTH = 28_000_000;

export const IpcContracts = {
  'booth:get-snapshot': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:start': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:accept-shot': {
    request: z
      .object({ shotNumber: z.number().int().min(MIN_FRAME_SLOTS).max(MAX_FRAME_SLOTS) })
      .strict(),
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:retake-shot': {
    request: z
      .object({ shotNumber: z.number().int().min(MIN_FRAME_SLOTS).max(MAX_FRAME_SLOTS) })
      .strict(),
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:retake-all': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:accept-photos': {
    request: z
      .object({
        frameId: OpaqueIdSchema,
        print: SessionPrintRequestSchema.nullable().default(null),
      })
      .strict(),
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:retry-upload': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:finish-offline': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:done': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:cancel-session': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'booth:get-cameras': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(CameraConfigSchema),
  },
  'booth:set-camera': {
    request: z
      .object({
        adapter: CameraAdapterKindSchema,
        deviceId: z.string().nullable().optional(),
        resolution: CameraResolutionSchema.default('1080p'),
        zoomPercent: CameraZoomPercentSchema.optional(),
        alwaysActive: z.boolean().default(false),
      })
      .strict(),
    response: rpcResultSchema(CameraConfigSchema),
  },
  'booth:submit-camera-frame': {
    request: z
      .object({
        captureId: OpaqueIdSchema,
        jpegBase64: z
          .string()
          .min(4)
          .max(MAX_CAMERA_FRAME_BASE64_LENGTH)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Camera frame must be standard base64'),
      })
      .strict(),
    response: rpcResultSchema(EmptyResponseSchema),
  },
  'booth:set-camera-preview': {
    request: z
      .object({
        active: z.boolean(),
        adapter: CameraAdapterKindSchema.optional(),
      })
      .strict(),
    response: rpcResultSchema(EmptyResponseSchema),
  },
  'qr-station:get-state': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(QrStationStateSchema),
  },
  'qr-station:dismiss': {
    request: z
      .object({
        sessionId: OpaqueIdSchema.optional().nullable(),
      })
      .strict()
      .default({}),
    response: rpcResultSchema(QrStationStateSchema),
  },
  'qr-station:retry-upload': {
    request: z
      .object({
        sessionId: OpaqueIdSchema,
      })
      .strict(),
    response: rpcResultSchema(QrStationStateSchema),
  },
  'qr-station:finish-offline': {
    request: z
      .object({
        sessionId: OpaqueIdSchema,
      })
      .strict(),
    response: rpcResultSchema(QrStationStateSchema),
  },
  'gallery:get-recent': {
    request: z
      .object({
        refresh: z.boolean().default(false),
      })
      .strict()
      .default({ refresh: false }),
    response: rpcResultSchema(z.array(GalleryItemSchema)),
  },
  'gallery:repair-cloud-photo': {
    request: z.object({ sessionId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(GalleryCloudRepairResultSchema),
  },
  'print:get-health': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(PrinterHealthSchema),
  },
  'print:list-jobs': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(z.array(PrintJobSummarySchema)),
  },
  'print:cancel-job': {
    request: z.object({ jobId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(PrintJobSummarySchema),
  },
  'print:resolve-job': {
    request: z
      .object({ jobId: OpaqueIdSchema, resolution: z.enum(['print_again', 'printed']) })
      .strict(),
    response: rpcResultSchema(PrintJobSummarySchema),
  },
  'print:reprint': {
    request: z.object({ sessionId: OpaqueIdSchema, copies: PrintCopiesSchema }).strict(),
    response: rpcResultSchema(z.array(PrintJobSummarySchema)),
  },
  'admin:printer:list': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(z.array(PrinterSummarySchema)),
  },
  'admin:printer:get-settings': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(
      z
        .object({
          settings: PrinterSettingsSchema,
          capabilities: PrinterCapabilitiesSchema.nullable(),
        })
        .strict(),
    ),
  },
  'admin:printer:get-capabilities': {
    request: z.object({ printerName: z.string().min(1).max(260) }).strict(),
    response: rpcResultSchema(PrinterCapabilitiesSchema),
  },
  'admin:printer:save-settings': {
    request: z
      .object({
        printerName: z.string().min(1).max(260).nullable(),
        paperRawKind: z.number().int().nullable(),
        paperName: z.string().max(260).nullable(),
        timeoutSeconds: z.number().int().min(30).max(1_800),
        expectedRevision: z.number().int().nonnegative(),
      })
      .strict(),
    response: rpcResultSchema(PrinterSettingsSchema),
  },
  'admin:printer:choose-icc-profile': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(PrinterSettingsSchema),
  },
  'admin:printer:clear-icc-profile': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(PrinterSettingsSchema),
  },
  'admin:printer:print-test-page': {
    request: z.object({ kind: z.enum(['calibration', 'color_test']) }).strict(),
    response: rpcResultSchema(PrintJobSummarySchema),
  },
  'admin:get-auth-status': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(AdminAuthStatusSchema),
  },
  'admin:login': {
    request: z.object({ passcode: PasscodeSchema }).strict(),
    response: rpcResultSchema(AdminAuthStatusSchema),
  },
  'admin:logout': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(EmptyResponseSchema),
  },
  'admin:bootstrap-passcode': {
    request: z.object({ passcode: PasscodeSchema }).strict(),
    response: rpcResultSchema(AdminAuthStatusSchema),
  },
  'admin:change-passcode': {
    request: z.object({ currentPasscode: PasscodeSchema, newPasscode: PasscodeSchema }).strict(),
    response: rpcResultSchema(EmptyResponseSchema),
  },
  'admin:get-settings': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(AdminSettingsSchema),
  },
  'admin:save-settings': {
    request: z
      .object({
        googleFormsUrl: OptionalGoogleFormsUrlSchema,
        recruitmentButtonText: RecruitmentButtonTextSchema,
        lanEnabled: z.boolean(),
        lanBindHost: z.ipv4(),
        lanPort: z.number().int().min(1_024).max(65_535),
        expectedRevision: z.number().int().nonnegative(),
      })
      .strict(),
    response: rpcResultSchema(AdminSettingsSchema),
  },
  'admin:save-capture-settings': {
    request: SaveCaptureSettingsInputSchema,
    response: rpcResultSchema(AdminSettingsSchema),
  },
  'admin:google-photos:get-status': {
    request: z
      .object({
        verifyAuth: z.boolean().optional(),
      })
      .strict()
      .default({}),
    response: rpcResultSchema(GooglePhotosStatusSchema),
  },
  'admin:google-photos:save-config': {
    request: GooglePhotosConfigSchema,
    response: rpcResultSchema(GooglePhotosConfigSchema),
  },
  'admin:google-photos:resolve-album': {
    request: z.object({ shareUrl: z.string().min(1) }).strict(),
    response: rpcResultSchema(
      z
        .object({
          albumId: z.string(),
          albumTitle: z.string(),
          shareUrl: z.string(),
          productUrl: z.string().optional(),
        })
        .strict(),
    ),
  },
  'admin:google-photos:create-album': {
    request: z.object({ title: z.string().min(1).max(120) }).strict(),
    response: rpcResultSchema(
      z
        .object({
          albumId: z.string(),
          albumTitle: z.string(),
          shareUrl: z.string(),
          productUrl: z.string().optional(),
        })
        .strict(),
    ),
  },
  'admin:google-photos:list-albums': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(
      z.array(
        z
          .object({
            id: z.string(),
            title: z.string(),
            shareUrl: z.string().optional(),
            productUrl: z.string().optional(),
          })
          .strict(),
      ),
    ),
  },
  'admin:google-photos:sync-now': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(
      z
        .object({
          processed: z.number(),
          succeeded: z.number(),
          failed: z.number(),
        })
        .strict(),
    ),
  },
  'admin:google-photos:test-upload': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(z.object({ success: z.boolean(), message: z.string() }).strict()),
  },
  'admin:google-photos:disconnect': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(EmptyResponseSchema),
  },
  'admin:get-displays': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(z.array(DisplayInfoSchema)),
  },
  'admin:swap-displays': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(z.array(DisplayInfoSchema)),
  },
  'admin:save-dual-display-settings': {
    request: DualDisplaySettingsSchema,
    response: rpcResultSchema(DualDisplaySettingsSchema),
  },
  'admin:list-frames': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(z.array(FrameSummarySchema)),
  },
  'admin:choose-frame': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(FrameImportCandidateSchema.nullable()),
  },
  'admin:add-frame': {
    request: z
      .object({
        candidateId: OpaqueIdSchema,
        name: z.string().trim().min(1).max(120),
        shotCount: z.number().int().min(MIN_FRAME_SLOTS).max(MAX_FRAME_SLOTS),
      })
      .strict(),
    response: rpcResultSchema(FrameSummarySchema.nullable()),
  },
  'admin:replace-frame-image': {
    request: z.object({ frameId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(FrameSummarySchema.nullable()),
  },
  'admin:update-frame-layout': {
    request: z
      .object({
        frameId: OpaqueIdSchema,
        name: z.string().trim().min(1).max(120),
        slots: FrameLayoutSchema,
        expectedRevision: z.number().int().nonnegative(),
      })
      .strict(),
    response: rpcResultSchema(FrameSummarySchema),
  },
  'admin:delete-frame': {
    request: z.object({ frameId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(z.array(FrameSummarySchema)),
  },
  'admin:activate-frame': {
    request: z.object({ frameId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(FrameSummarySchema),
  },
  'admin:move-frame': {
    request: z
      .object({
        frameId: OpaqueIdSchema,
        direction: z.union([z.literal('up'), z.literal('down')]),
      })
      .strict(),
    response: rpcResultSchema(z.array(FrameSummarySchema)),
  },
  'admin:choose-lan-certificate': {
    request: z.object({ passphrase: z.string().min(1).max(1_024) }).strict(),
    response: rpcResultSchema(SuccessMessageSchema.nullable()),
  },
  'admin:list-upload-jobs': {
    request: z
      .object({
        cursor: z.string().max(200).nullable().default(null),
        limit: z.number().int().min(1).max(100).default(50),
      })
      .strict(),
    response: rpcResultSchema(
      z
        .object({
          items: z.array(UploadJobSummarySchema),
          nextCursor: z.string().max(200).nullable(),
        })
        .strict(),
    ),
  },
  'admin:retry-upload': {
    request: z.object({ uploadJobId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(UploadJobSummarySchema),
  },
  'admin:get-health': {
    request: EmptyRequestSchema,
    response: rpcResultSchema(AdminHealthSchema),
  },
  'admin:restart-session': {
    request: z.object({ sessionId: OpaqueIdSchema }).strict(),
    response: rpcResultSchema(BoothSnapshotSchema),
  },
  'admin:connect-cloud': {
    request: z
      .object({
        email: z.email().max(320),
        password: z.string().min(1).max(1_024),
        supabaseUrl: z.url().max(500).optional().nullable(),
        supabasePublishableKey: z.string().trim().min(20).max(1_000).optional().nullable(),
      })
      .strict(),
    response: rpcResultSchema(SuccessMessageSchema),
  },
  'admin:open-external-url': {
    request: z.object({ url: z.string().min(1).max(2_000) }).strict(),
    response: rpcResultSchema(EmptyResponseSchema),
  },
} as const;

export const BOOTH_SNAPSHOT_EVENT = 'booth:snapshot-changed' as const;
export const BoothSnapshotEventSchema = BoothSnapshotSchema;

export const QR_STATION_EVENT = 'booth:qr-station-changed' as const;
export const QrStationEventSchema = QrStationStateSchema;
export type QrStationEvent = z.infer<typeof QrStationEventSchema>;

export const CAMERA_FRAME_REQUEST_EVENT = 'booth:camera-frame-requested' as const;
export const CameraFrameRequestEventSchema = z
  .object({ captureId: OpaqueIdSchema, deadlineAt: z.number().int().positive() })
  .strict();
export type CameraFrameRequestEvent = z.infer<typeof CameraFrameRequestEventSchema>;

export const CAMERA_PREVIEW_FRAME_EVENT = 'booth:camera-preview-frame' as const;
export const CameraPreviewFrameEventSchema = z
  .object({
    jpegBase64: z.string().min(4).max(2_000_000),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .strict();
export type CameraPreviewFrameEvent = z.infer<typeof CameraPreviewFrameEventSchema>;

export const PRINTER_HEALTH_EVENT = 'print:health-changed' as const;
export const PrinterHealthEventSchema = PrinterHealthSchema;

export const CAMERA_CONFIG_EVENT = 'booth:camera-config-changed' as const;
export const CameraConfigEventSchema = CameraConfigSchema;

export const DISPLAYS_CHANGED_EVENT = 'admin:displays-changed' as const;
export const DisplaysChangedEventSchema = z.array(DisplayInfoSchema);

export type IpcChannel = keyof typeof IpcContracts;
export type IpcRequest<C extends IpcChannel> = z.input<(typeof IpcContracts)[C]['request']>;
export type IpcResponse<C extends IpcChannel> = z.output<(typeof IpcContracts)[C]['response']>;

export type GraceBoothBridge = {
  booth: {
    getSnapshot(): Promise<RpcResult<BoothSnapshot>>;
    start(): Promise<RpcResult<BoothSnapshot>>;
    acceptShot(shotNumber: number): Promise<RpcResult<BoothSnapshot>>;
    retakeShot(shotNumber: number): Promise<RpcResult<BoothSnapshot>>;
    retakeAll(): Promise<RpcResult<BoothSnapshot>>;
    acceptPhotos(input: {
      frameId: string;
      print?: SessionPrintRequest | null;
    }): Promise<RpcResult<BoothSnapshot>>;
    retryUpload(): Promise<RpcResult<BoothSnapshot>>;
    finishOffline(): Promise<RpcResult<BoothSnapshot>>;
    done(): Promise<RpcResult<BoothSnapshot>>;
    cancelSession(): Promise<RpcResult<BoothSnapshot>>;
    getCameras(): Promise<RpcResult<CameraConfig>>;
    setCamera(input: {
      adapter: CameraAdapterKind;
      deviceId?: string | null;
      resolution: CameraResolution;
      zoomPercent?: number;
      alwaysActive: boolean;
    }): Promise<RpcResult<CameraConfig>>;
    submitCameraFrame(captureId: string, jpegBase64: string): Promise<RpcResult<EmptyResponse>>;
    setCameraPreview(
      active: boolean,
      adapter?: CameraAdapterKind,
    ): Promise<RpcResult<EmptyResponse>>;
    subscribe(listener: (snapshot: BoothSnapshot) => void): () => void;
    onCameraFrameRequest(listener: (request: CameraFrameRequestEvent) => void): () => void;
    onCameraPreviewFrame(listener: (frame: CameraPreviewFrameEvent) => void): () => void;
    onCameraConfigChange?: (listener: (config: CameraConfig) => void) => () => void;
  };
  qrStation: {
    getState(): Promise<RpcResult<QrStationState>>;
    dismiss(sessionId?: string | null): Promise<RpcResult<QrStationState>>;
    retryUpload(sessionId: string): Promise<RpcResult<QrStationState>>;
    finishOffline(sessionId: string): Promise<RpcResult<QrStationState>>;
    subscribe(listener: (state: QrStationState) => void): () => void;
  };
  gallery: {
    getRecent(options?: { refresh?: boolean }): Promise<RpcResult<GalleryItem[]>>;
    repairCloudPhoto(sessionId: string): Promise<RpcResult<GalleryCloudRepairResult>>;
  };
  print: {
    getHealth(): Promise<RpcResult<PrinterHealth>>;
    listJobs(): Promise<RpcResult<PrintJobSummary[]>>;
    cancelJob(jobId: string): Promise<RpcResult<PrintJobSummary>>;
    resolveJob(
      jobId: string,
      resolution: 'print_again' | 'printed',
    ): Promise<RpcResult<PrintJobSummary>>;
    reprint(sessionId: string, copies: number): Promise<RpcResult<PrintJobSummary[]>>;
    subscribe(listener: (health: PrinterHealth) => void): () => void;
  };
  admin: {
    getAuthStatus(): Promise<RpcResult<AdminAuthStatus>>;
    login(passcode: string): Promise<RpcResult<AdminAuthStatus>>;
    logout(): Promise<RpcResult<EmptyResponse>>;
    bootstrapPasscode(passcode: string): Promise<RpcResult<AdminAuthStatus>>;
    changePasscode(currentPasscode: string, newPasscode: string): Promise<RpcResult<EmptyResponse>>;
    getSettings(): Promise<RpcResult<AdminSettings>>;
    saveSettings(input: {
      googleFormsUrl: string | null;
      recruitmentButtonText: string;
      lanEnabled: boolean;
      lanBindHost: string;
      lanPort: number;
      expectedRevision: number;
    }): Promise<RpcResult<AdminSettings>>;
    saveCaptureSettings(input: SaveCaptureSettingsInput): Promise<RpcResult<AdminSettings>>;
    getGooglePhotosStatus(options?: {
      verifyAuth?: boolean;
    }): Promise<RpcResult<GooglePhotosStatus>>;
    saveGooglePhotosConfig(config: GooglePhotosConfig): Promise<RpcResult<GooglePhotosConfig>>;
    createGooglePhotosAlbum(title: string): Promise<
      RpcResult<{
        albumId: string;
        albumTitle: string;
        shareUrl: string;
        productUrl?: string | undefined;
      }>
    >;
    listGooglePhotosAlbums(): Promise<
      RpcResult<
        {
          id: string;
          title: string;
          shareUrl?: string | undefined;
          productUrl?: string | undefined;
        }[]
      >
    >;
    resolveGooglePhotosAlbum(shareUrl: string): Promise<
      RpcResult<{
        albumId: string;
        albumTitle: string;
        shareUrl: string;
        productUrl?: string | undefined;
      }>
    >;
    syncGooglePhotosNow(): Promise<
      RpcResult<{ processed: number; succeeded: number; failed: number }>
    >;
    testGooglePhotosUpload(): Promise<RpcResult<{ success: boolean; message: string }>>;
    disconnectGooglePhotos(): Promise<RpcResult<EmptyResponse>>;
    getDisplays(): Promise<RpcResult<DisplayInfo[]>>;
    swapDisplays(): Promise<RpcResult<DisplayInfo[]>>;
    saveDualDisplaySettings(input: DualDisplaySettings): Promise<RpcResult<DualDisplaySettings>>;
    onDisplaysChange?: (listener: (displays: DisplayInfo[]) => void) => () => void;
    listFrames(): Promise<RpcResult<FrameSummary[]>>;
    chooseFrame(): Promise<RpcResult<FrameImportCandidate | null>>;
    addFrame(input: {
      candidateId: string;
      name: string;
      shotCount: number;
    }): Promise<RpcResult<FrameSummary | null>>;
    replaceFrameImage(input: { frameId: string }): Promise<RpcResult<FrameSummary | null>>;
    updateFrameLayout(input: {
      frameId: string;
      name: string;
      slots: FrameLayout;
      expectedRevision: number;
    }): Promise<RpcResult<FrameSummary>>;
    deleteFrame(frameId: string): Promise<RpcResult<FrameSummary[]>>;
    activateFrame(frameId: string): Promise<RpcResult<FrameSummary>>;
    moveFrame(input: {
      frameId: string;
      direction: 'up' | 'down';
    }): Promise<RpcResult<FrameSummary[]>>;
    chooseLanCertificate(passphrase: string): Promise<RpcResult<{ message: string } | null>>;
    listUploadJobs(input?: {
      cursor?: string | null;
      limit?: number;
    }): Promise<RpcResult<{ items: UploadJobSummary[]; nextCursor: string | null }>>;
    retryUpload(uploadJobId: string): Promise<RpcResult<UploadJobSummary>>;
    getHealth(): Promise<RpcResult<AdminHealth>>;
    restartSession(sessionId: string): Promise<RpcResult<BoothSnapshot>>;
    connectCloud(
      email: string,
      password: string,
      supabaseUrl?: string | null,
      supabasePublishableKey?: string | null,
    ): Promise<RpcResult<{ message: string }>>;
    openExternalUrl(url: string): Promise<RpcResult<EmptyResponse>>;
    listPrinters(): Promise<RpcResult<PrinterSummary[]>>;
    getPrinterSettings(): Promise<
      RpcResult<{ settings: PrinterSettings; capabilities: PrinterCapabilities | null }>
    >;
    getPrinterCapabilities(printerName: string): Promise<RpcResult<PrinterCapabilities>>;
    savePrinterSettings(input: {
      printerName: string | null;
      paperRawKind: number | null;
      paperName: string | null;
      timeoutSeconds: number;
      expectedRevision: number;
    }): Promise<RpcResult<PrinterSettings>>;
    chooseIccProfile(): Promise<RpcResult<PrinterSettings>>;
    clearIccProfile(): Promise<RpcResult<PrinterSettings>>;
    printTestPage(kind: 'calibration' | 'color_test'): Promise<RpcResult<PrintJobSummary>>;
  };
};

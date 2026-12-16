import {
  ArrowClockwise,
  ArrowsLeftRight,
  ArrowSquareOut,
  Camera,
  CloudArrowUp,
  SquaresFour,
  CheckCircle,
  Cloud,
  Copy,
  Desktop,
  Eye,
  EyeSlash,
  FileLock,
  Images,
  Key,
  LinkSimple,
  LockKey,
  PaperPlaneTilt,
  Printer,
  ShieldCheck,
  Trash,
  WifiHigh,
} from '@grace-booth/ui';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type {
  AdminHealth,
  AdminSettings as AdminSettingsData,
  DisplayInfo,
  DualDisplayMode,
  PrinterHealth,
  SaveCaptureSettingsInput,
  UploadJobSummary,
} from '@grace-booth/shared';
import {
  Alert,
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Fieldset,
  FieldsetLegend,
  Form,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@grace-booth/ui';

import { SettingsOverview } from './SettingsOverview';
import { CaptureSettingsCard } from './CaptureSettingsCard';
import { PrinterSettingsCard } from './PrinterSettingsCard';
import { RetryImage } from '../components/DeliveryImage';

function formatTimestamp(value: number | null): string {
  if (!value) {
    return 'Not scheduled';
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function jobLabel(job: UploadJobSummary): string {
  return job.state.replaceAll('_', ' ');
}

const JOB_BADGE_VARIANT: Record<
  UploadJobSummary['state'],
  'error' | 'warning' | 'success' | 'info' | 'secondary'
> = {
  queued: 'warning',
  creating_upload: 'info',
  uploading: 'info',
  confirming: 'info',
  retry_wait: 'warning',
  failed: 'error',
  succeeded: 'success',
  cancelled: 'secondary',
};

const SETTINGS_SECTIONS = [
  ['overview', 'Overview', SquaresFour, ''],
  ['capture', 'Capture', Camera, 'Booth'],
  ['displays', 'Displays', Desktop, ''],
  ['printer', 'Printer', Printer, ''],
  ['network', 'Network', WifiHigh, 'Delivery'],
  ['google', 'Google Photos', Images, ''],
  ['queue', 'Upload queue', CloudArrowUp, ''],
  ['security', 'Security & Cloud', LockKey, 'System'],
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number][0];

type AdminSettingsProps = {
  busy?: boolean;
  error?: string | null;
  health: AdminHealth | null;
  printerHealth?: PrinterHealth | null;
  jobs: UploadJobSummary[];
  onChangePasscode: (currentPasscode: string, newPasscode: string) => void;
  onChooseLanCertificate: (passphrase: string) => void;
  onConnectCloud: (
    email: string,
    password: string,
    supabaseUrl?: string | null,
    supabasePublishableKey?: string | null,
  ) => void;
  onOpenCameras?: () => void;
  onOpenFrameEditor?: () => void;
  onRefresh: () => void;
  onRetryJob?: (jobId: string) => void;
  onSaveCaptureSettings?: (input: SaveCaptureSettingsInput) => void;
  onSaveSettings: (input: {
    googleFormsUrl: string | null;
    recruitmentButtonText: string;
    lanEnabled: boolean;
    lanBindHost: string;
    lanPort: number;
    expectedRevision: number;
  }) => void;
  settings: AdminSettingsData;
  status?: string | null;
};

export function SettingsNavigation({
  section,
  navigate,
  failures,
}: {
  section: SettingsSection | null;
  navigate: (id: SettingsSection) => void;
  failures: number;
}) {
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      {SETTINGS_SECTIONS.map(([id, label, Icon, group]) => (
        <div key={id}>
          {group && <span className="settings-nav__group">{group}</span>}
          <a
            href={`#settings-${id}`}
            aria-current={section === id ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              navigate(id);
            }}
          >
            <Icon aria-hidden="true" />
            {label}
            {id === 'queue' && failures > 0 && (
              <span aria-hidden="true" className="settings-count">
                {failures}
              </span>
            )}
          </a>
        </div>
      ))}
    </nav>
  );
}

export function AdminSettings({
  section,
  navigate,
  busy = false,
  error,
  health,
  printerHealth,
  jobs,
  onChangePasscode,
  onChooseLanCertificate,
  onConnectCloud,
  onOpenCameras,
  onOpenFrameEditor,
  onRefresh,
  onRetryJob,
  onSaveCaptureSettings,
  onSaveSettings,
  settings,
  status,
}: AdminSettingsProps & {
  section: SettingsSection;
  navigate: (id: SettingsSection) => void;
}) {
  const [googleFormsUrl, setGoogleFormsUrl] = useState(settings.googleFormsUrl ?? '');
  const [recruitmentButtonText, setRecruitmentButtonText] = useState(
    settings.recruitmentButtonText,
  );
  const [lanEnabled, setLanEnabled] = useState(settings.lan.enabled);
  const [lanBindHost, setLanBindHost] = useState(settings.lan.bindHost);
  const [lanPort, setLanPort] = useState(String(settings.lan.port));
  const [dualMode, setDualMode] = useState<DualDisplayMode>(settings.dualDisplay.mode);
  const [swapDisplays, setSwapDisplays] = useState(settings.dualDisplay.swapDisplays);
  const [qrDismissSeconds, setQrDismissSeconds] = useState(settings.dualDisplay.qrDismissSeconds);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [googlePhotosEnabled, setGooglePhotosEnabled] = useState(settings.googlePhotos.enabled);
  const [googlePhotosEmail, setGooglePhotosEmail] = useState(
    settings.googlePhotos.connectedEmail ?? '',
  );
  const [googlePhotosShareUrl, setGooglePhotosShareUrl] = useState(
    settings.googlePhotos.albumShareUrl ?? '',
  );
  const [googlePhotosAlbumTitle, setGooglePhotosAlbumTitle] = useState(
    settings.googlePhotos.albumTitle ?? '',
  );
  const [googlePhotosAlbumId, setGooglePhotosAlbumId] = useState(
    settings.googlePhotos.albumId ?? '',
  );
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [availableAlbums, setAvailableAlbums] = useState<
    { id: string; title: string; shareUrl?: string | undefined }[]
  >([]);
  const [hasRefreshToken, setHasRefreshToken] = useState(true);
  const [hasCredentials, setHasCredentials] = useState(true);
  const [authValid, setAuthValid] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleActionBusy, setGoogleActionBusy] = useState<string | null>(null);
  const [googleStats, setGoogleStats] = useState({
    syncedCount: 0,
    pendingCount: 0,
    failedCount: 0,
  });
  const [copiedLink, setCopiedLink] = useState(false);
  const [googleFeedback, setGoogleFeedback] = useState<string | null>(null);
  const statsLoadedRef = useRef(false);
  const pollInFlightRef = useRef(false);

  const isAuthErrorMessage = (message: string | null | undefined): boolean => {
    if (!message) return false;
    const lower = message.toLowerCase();
    return (
      lower.includes('invalid_grant') ||
      lower.includes('google_auth_expired') ||
      lower.includes('google authentication failed') ||
      lower.includes('re-authorize') ||
      lower.includes('token has been expired or revoked')
    );
  };

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const next = settingsRef.current;
    setGoogleFormsUrl(next.googleFormsUrl ?? '');
    setRecruitmentButtonText(next.recruitmentButtonText);
    setLanEnabled(next.lan.enabled);
    setLanBindHost(next.lan.bindHost);
    setLanPort(String(next.lan.port));
    setDualMode(next.dualDisplay.mode);
    setSwapDisplays(next.dualDisplay.swapDisplays);
    setQrDismissSeconds(next.dualDisplay.qrDismissSeconds);
    setGooglePhotosEnabled(next.googlePhotos.enabled);
    setGooglePhotosEmail(next.googlePhotos.connectedEmail ?? '');
    setGooglePhotosShareUrl(next.googlePhotos.albumShareUrl ?? '');
    setGooglePhotosAlbumTitle(next.googlePhotos.albumTitle ?? '');
    setGooglePhotosAlbumId(next.googlePhotos.albumId ?? '');
  }, [settings.revision]);

  const persistGooglePhotosConfig = async (
    overrides: {
      enabled?: boolean;
      connectedEmail?: string | null;
      albumId?: string | null;
      albumTitle?: string | null;
      albumShareUrl?: string | null;
    } = {},
  ) => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.saveGooglePhotosConfig) return null;
    const trimToNull = (value: string | null | undefined): string | null => {
      const trimmed = value?.trim() ?? '';
      return trimmed.length > 0 ? trimmed : null;
    };
    const enabled = overrides.enabled ?? googlePhotosEnabled;
    const connectedEmail =
      trimToNull(overrides.connectedEmail ?? googlePhotosEmail) ??
      trimToNull(settings.googlePhotos.connectedEmail);
    const rawAlbumId = overrides.albumId !== undefined ? overrides.albumId : googlePhotosAlbumId;
    const rawAlbumTitle =
      overrides.albumTitle !== undefined ? overrides.albumTitle : googlePhotosAlbumTitle;
    const rawAlbumShareUrl =
      overrides.albumShareUrl !== undefined ? overrides.albumShareUrl : googlePhotosShareUrl;
    try {
      const res = await bridge.admin.saveGooglePhotosConfig({
        enabled,
        connectedEmail,
        albumId: trimToNull(rawAlbumId),
        albumTitle: trimToNull(rawAlbumTitle),
        albumShareUrl: trimToNull(rawAlbumShareUrl),
      });
      if (res.ok) {
        onRefresh();
      } else {
        setGoogleFeedback(`Could not save Google Photos settings: ${res.error.message}`);
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save Google Photos settings.';
      setGoogleFeedback(msg);
      return null;
    }
  };

  const fetchGoogleStatus = async (verifyAuth = false) => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.getGooglePhotosStatus) return;
    if (!verifyAuth && pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    if (verifyAuth) {
      setGoogleActionBusy('check-auth');
      setGoogleFeedback('Verifying Google Photos authorization...');
    }
    try {
      const res = await bridge.admin.getGooglePhotosStatus(verifyAuth ? { verifyAuth: true } : {});
      if (res.ok) {
        const remoteEmail = res.data.config.connectedEmail;
        if (remoteEmail) {
          setGooglePhotosEmail(remoteEmail);
        } else if (!res.data.hasRefreshToken) {
          setGooglePhotosEmail('');
        }
        const remoteReachable = !res.data.authError?.toLowerCase().includes('unreachable');
        if (remoteReachable || !statsLoadedRef.current) {
          setGoogleStats(res.data.stats);
          if (remoteReachable) statsLoadedRef.current = true;
        }
        setHasRefreshToken(res.data.hasRefreshToken);
        setHasCredentials(res.data.hasCredentials);
        const valid = res.data.authValid ?? res.data.hasRefreshToken;
        setAuthValid(valid);
        setAuthError(res.data.authError ?? null);
        if (verifyAuth) {
          if (!res.data.hasCredentials) {
            setGoogleFeedback('Google OAuth secrets are missing in Supabase Edge Functions.');
          } else if (!remoteEmail && !res.data.hasRefreshToken) {
            setGoogleFeedback(
              'No Google account is authorized yet. Click "Authorize Google Account" to connect.',
            );
          } else if (!valid || !res.data.hasRefreshToken) {
            setGoogleFeedback(
              res.data.authError
                ? `Google authorization expired: ${res.data.authError} Click "Re-authorize".`
                : 'Google authorization expired or revoked. Click "Re-authorize".',
            );
          } else {
            setGoogleFeedback(
              `Google Photos authorization is active${remoteEmail ? ` for ${remoteEmail}` : ''}.`,
            );
          }
          onRefresh();
        }
      } else if (verifyAuth) {
        if (isAuthErrorMessage(res.error.message)) setAuthValid(false);
        setGoogleFeedback(`Could not check Google Photos status: ${res.error.message}`);
      }
    } catch (err) {
      if (verifyAuth) {
        const msg = err instanceof Error ? err.message : 'Could not check Google Photos status.';
        setGoogleFeedback(msg);
      }
    } finally {
      pollInFlightRef.current = false;
      if (verifyAuth) setGoogleActionBusy(null);
    }
  };

  const fetchGoogleStatusRef = useRef(fetchGoogleStatus);
  fetchGoogleStatusRef.current = fetchGoogleStatus;

  useEffect(() => {
    if (section !== 'google') return;
    let mounted = true;
    const poll = () => {
      if (!mounted) return;
      void fetchGoogleStatusRef.current(false);
    };
    poll();
    const interval = setInterval(poll, 10_000);
    const onFocus = () => poll();
    window.addEventListener('focus', onFocus);
    return () => {
      mounted = false;
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [section]);

  const handleResolveAlbum = async () => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.resolveGooglePhotosAlbum || !googlePhotosShareUrl.trim()) return;
    setGoogleActionBusy('resolve');
    setGoogleFeedback('Resolving album...');
    try {
      const res = await bridge.admin.resolveGooglePhotosAlbum(googlePhotosShareUrl.trim());
      if (res.ok) {
        setGooglePhotosAlbumTitle(res.data.albumTitle);
        setGooglePhotosAlbumId(res.data.albumId);
        setGooglePhotosShareUrl(res.data.shareUrl);
        setGoogleFeedback(`Resolved: ${res.data.albumTitle}`);
        void persistGooglePhotosConfig({
          albumId: res.data.albumId,
          albumTitle: res.data.albumTitle,
          albumShareUrl: res.data.shareUrl,
        });
      } else {
        if (isAuthErrorMessage(res.error.message)) {
          setAuthValid(false);
          setAuthError(res.error.message);
        }
        setGoogleFeedback(`Could not resolve album: ${res.error.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error resolving album link.';
      if (isAuthErrorMessage(msg)) setAuthValid(false);
      setGoogleFeedback(msg);
    } finally {
      setGoogleActionBusy(null);
    }
  };

  const handleCreateAlbum = async () => {
    const bridge = window.graceBooth;
    const title = newAlbumTitle.trim() || 'M.A.T. Photobooth';
    if (!bridge?.admin.createGooglePhotosAlbum) return;
    setGoogleActionBusy('create');
    setGoogleFeedback(`Creating shared album "${title}" in Google Photos...`);
    try {
      const res = await bridge.admin.createGooglePhotosAlbum(title);
      if (res.ok) {
        setGooglePhotosAlbumTitle(res.data.albumTitle);
        setGooglePhotosAlbumId(res.data.albumId);
        setGooglePhotosShareUrl(res.data.shareUrl);
        setGooglePhotosEnabled(true);
        setNewAlbumTitle('');
        setAuthValid(true);
        setAuthError(null);
        setGoogleFeedback(`Shared album "${res.data.albumTitle}" created and active!`);
        await bridge.admin.saveGooglePhotosConfig({
          enabled: true,
          connectedEmail: googlePhotosEmail.trim() || null,
          albumId: res.data.albumId,
          albumTitle: res.data.albumTitle,
          albumShareUrl: res.data.shareUrl,
        });
        onRefresh();
      } else {
        if (isAuthErrorMessage(res.error.message)) {
          setAuthValid(false);
          setAuthError(res.error.message);
        }
        setGoogleFeedback(`Failed to create album: ${res.error.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create album in Google Photos.';
      if (isAuthErrorMessage(msg)) setAuthValid(false);
      setGoogleFeedback(msg);
    } finally {
      setGoogleActionBusy(null);
    }
  };

  const handleLoadAlbums = async () => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.listGooglePhotosAlbums) return;
    setGoogleActionBusy('browse');
    setGoogleFeedback('Fetching albums from Google Photos...');
    try {
      const res = await bridge.admin.listGooglePhotosAlbums();
      if (res.ok) {
        setAvailableAlbums(res.data);
        setAuthValid(true);
        setAuthError(null);
        if (res.data.length === 0) {
          setGoogleFeedback(
            'No Photobooth-created albums found yet. Use "Create & Select" above to make one.',
          );
        } else {
          setGoogleFeedback(`Loaded ${res.data.length} album(s) from Google Photos.`);
        }
      } else {
        if (isAuthErrorMessage(res.error.message)) {
          setAuthValid(false);
          setAuthError(res.error.message);
        }
        setGoogleFeedback(`Failed to fetch albums: ${res.error.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch albums from Google Photos.';
      if (isAuthErrorMessage(msg)) setAuthValid(false);
      setGoogleFeedback(msg);
    } finally {
      setGoogleActionBusy(null);
    }
  };

  const handleSyncNow = async () => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.syncGooglePhotosNow) return;
    setGoogleActionBusy('sync');
    setGoogleFeedback('Syncing queued photos to Google Photos...');
    try {
      const res = await bridge.admin.syncGooglePhotosNow();
      if (res.ok) {
        setGoogleFeedback(
          `Sync complete: ${res.data.succeeded} uploaded, ${res.data.failed} failed (${res.data.processed} processed).`,
        );
        await fetchGoogleStatus(false);
        onRefresh();
      } else {
        if (isAuthErrorMessage(res.error.message)) {
          setAuthValid(false);
          setAuthError(res.error.message);
        }
        setGoogleFeedback(`Sync operation failed: ${res.error.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to execute sync.';
      setGoogleFeedback(msg);
    } finally {
      setGoogleActionBusy(null);
    }
  };

  const handleSaveGooglePhotos = async (event?: React.SyntheticEvent) => {
    event?.preventDefault();
    const bridge = window.graceBooth;
    if (!bridge?.admin.saveGooglePhotosConfig) return;
    setGoogleActionBusy('save');
    setGoogleFeedback('Saving configuration...');
    try {
      const res = await bridge.admin.saveGooglePhotosConfig({
        enabled: googlePhotosEnabled,
        connectedEmail: googlePhotosEmail.trim() || null,
        albumId: googlePhotosAlbumId.trim() || null,
        albumTitle: googlePhotosAlbumTitle.trim() || null,
        albumShareUrl: googlePhotosShareUrl.trim() || null,
      });
      if (res.ok) {
        setGoogleFeedback('Google Photos configuration saved.');
        onRefresh();
      } else {
        setGoogleFeedback(`Failed to save configuration: ${res.error.message}`);
      }
    } catch {
      setGoogleFeedback('Failed to save Google Photos configuration.');
    } finally {
      setGoogleActionBusy(null);
    }
  };

  const handleConnectGoogleOAuth = () => {
    const trimmedInput = supabaseUrl.trim();
    const trimmedSaved = settings.supabaseUrl?.trim();
    const baseUrl =
      trimmedInput.length > 0
        ? trimmedInput
        : trimmedSaved && trimmedSaved.length > 0
          ? trimmedSaved
          : 'https://bejgkclvsfbkpkflftxu.supabase.co';
    const authUrl = `${baseUrl.replace(/\/$/, '')}/functions/v1/google-photos-auth`;

    const bridge = window.graceBooth;
    if (bridge?.admin.openExternalUrl) {
      void bridge.admin.openExternalUrl(authUrl);
    } else {
      window.open(authUrl, '_blank');
    }
  };

  const handleCopyAlbumLink = () => {
    if (!googlePhotosShareUrl) return;
    void navigator.clipboard.writeText(googlePhotosShareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleOpenAlbumInBrowser = () => {
    if (!googlePhotosShareUrl) return;
    const bridge = window.graceBooth;
    if (bridge?.admin.openExternalUrl) {
      void bridge.admin.openExternalUrl(googlePhotosShareUrl);
    } else {
      window.open(googlePhotosShareUrl, '_blank');
    }
  };

  const handleTestGoogleUpload = async () => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.testGooglePhotosUpload) return;
    const selectedAlbumId = googlePhotosAlbumId.trim();
    if (!selectedAlbumId) {
      setGoogleFeedback(
        'Select or create a Google Photos album on this laptop before running a test upload.',
      );
      return;
    }
    setGoogleActionBusy('test');
    setGoogleFeedback('Sending test photo to Google Photos...');
    try {
      const unsavedSelection =
        selectedAlbumId !== (settings.googlePhotos.albumId ?? '') ||
        googlePhotosAlbumTitle.trim() !== (settings.googlePhotos.albumTitle ?? '');
      if (unsavedSelection) {
        const saved = await bridge.admin.saveGooglePhotosConfig({
          enabled: googlePhotosEnabled,
          connectedEmail: googlePhotosEmail.trim() || null,
          albumId: selectedAlbumId,
          albumTitle: googlePhotosAlbumTitle.trim() || null,
          albumShareUrl: googlePhotosShareUrl.trim() || null,
        });
        if (!saved.ok) {
          setGoogleFeedback(`Could not save target album before testing: ${saved.error.message}`);
          return;
        }
        onRefresh();
      }
      const res = await bridge.admin.testGooglePhotosUpload();
      if (res.ok) {
        if (!res.data.success && isAuthErrorMessage(res.data.message)) {
          setAuthValid(false);
          setAuthError(res.data.message);
        }
        setGoogleFeedback(res.data.message);
      } else {
        if (isAuthErrorMessage(res.error.message)) {
          setAuthValid(false);
          setAuthError(res.error.message);
        }
        setGoogleFeedback(`Test photo failed: ${res.error.message}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test photo failed.';
      setGoogleFeedback(msg);
    } finally {
      setGoogleActionBusy(null);
    }
  };

  const handleDisconnectGoogle = async () => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.disconnectGooglePhotos) return;
    setGoogleActionBusy('disconnect');
    try {
      const res = await bridge.admin.disconnectGooglePhotos();
      if (res.ok) {
        setGooglePhotosEnabled(false);
        setGooglePhotosEmail('');
        setGooglePhotosAlbumId('');
        setGooglePhotosAlbumTitle('');
        setGooglePhotosShareUrl('');
        setAvailableAlbums([]);
        setHasRefreshToken(false);
        setAuthValid(false);
        setAuthError(null);
        setGoogleFeedback('Google Photos disconnected.');
        onRefresh();
      } else {
        setGoogleFeedback(`Failed to disconnect Google Photos: ${res.error.message}`);
      }
    } catch {
      setGoogleFeedback('Failed to disconnect Google Photos.');
    } finally {
      setGoogleActionBusy(null);
    }
  };

  useEffect(() => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.getDisplays) return;
    let active = true;
    void bridge.admin
      .getDisplays()
      .then((res) => {
        if (active && res.ok) setDisplays(res.data);
      })
      .catch(() => {
        if (active) setDisplays([]);
      });
    const unsubscribe = bridge.admin.onDisplaysChange?.((nextDisplays) => {
      if (active) setDisplays(nextDisplays);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [settings.revision, health?.displays?.checkedAt]);

  const handleSwap = async () => {
    const bridge = window.graceBooth;
    if (!bridge?.admin.swapDisplays) return;
    setLocalError(null);
    try {
      const res = await bridge.admin.swapDisplays();
      if (res.ok) {
        setDisplays(res.data);
        setSwapDisplays((prev) => !prev);
      }
    } catch {
      setLocalError('Displays could not be swapped.');
    }
  };

  const handleSaveDualDisplay = async (event?: React.SyntheticEvent) => {
    event?.preventDefault();
    const bridge = window.graceBooth;
    if (!bridge?.admin.saveDualDisplaySettings) return;
    setLocalError(null);
    try {
      const res = await bridge.admin.saveDualDisplaySettings({
        mode: dualMode,
        swapDisplays,
        qrDismissSeconds,
      });
      if (res.ok) {
        onRefresh();
      }
    } catch {
      setLocalError('Dual display settings could not be saved.');
    }
  };
  const cloudHealthy = health?.cloud.state === 'healthy';
  const cloudDegraded = health?.cloud.state === 'degraded';
  const [supabaseUrl, setSupabaseUrl] = useState(cloudHealthy ? (settings.supabaseUrl ?? '') : '');
  const [supabasePublishableKey, setSupabasePublishableKey] = useState(
    cloudHealthy ? (settings.supabasePublishableKey ?? '') : '',
  );
  const [email, setEmail] = useState(cloudHealthy ? (settings.boothAccountEmail ?? '') : '');
  const [cloudPassword, setCloudPassword] = useState(
    cloudHealthy ? (settings.boothAccountPassword ?? '') : '',
  );
  const [showPublishableKey, setShowPublishableKey] = useState(false);
  const [showCloudPassword, setShowCloudPassword] = useState(false);
  const previousCloudHealthyRef = useRef(cloudHealthy);
  const [certificatePassphrase, setCertificatePassphrase] = useState('');
  const [validation, setValidation] = useState<{
    section: SettingsSection;
    message: string;
  } | null>(null);
  const localError = validation?.section === section ? validation.message : null;
  const setLocalError = (message: string | null) =>
    setValidation(message ? { section, message } : null);

  useEffect(() => {
    if (cloudHealthy) {
      setSupabaseUrl(settings.supabaseUrl ?? '');
      setSupabasePublishableKey(settings.supabasePublishableKey ?? '');
      setEmail(settings.boothAccountEmail ?? '');
      setCloudPassword(settings.boothAccountPassword ?? '');
    } else if (previousCloudHealthyRef.current) {
      setSupabaseUrl('');
      setSupabasePublishableKey('');
      setEmail('');
      setCloudPassword('');
      setShowPublishableKey(false);
      setShowCloudPassword(false);
    }
    previousCloudHealthyRef.current = cloudHealthy;
  }, [
    cloudHealthy,
    settings.supabaseUrl,
    settings.supabasePublishableKey,
    settings.boothAccountEmail,
    settings.boothAccountPassword,
  ]);

  const failedJobs = useMemo(() => jobs.filter((job) => job.state === 'failed'), [jobs]);
  const queueJobs = useMemo(
    () => jobs.filter((job) => job.state !== 'succeeded' && job.state !== 'cancelled'),
    [jobs],
  );

  const saveSettings = (event?: React.SyntheticEvent) => {
    event?.preventDefault();
    setLocalError(null);
    const parsedPort = Number(lanPort);
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setLocalError('LAN port must be between 1024 and 65535.');
      return;
    }
    const trimmedUrl = googleFormsUrl.trim();
    const trimmedButtonText = recruitmentButtonText.trim();
    if (
      trimmedButtonText.length === 0 ||
      trimmedButtonText.length > 80 ||
      /[\r\n]/u.test(trimmedButtonText)
    ) {
      setLocalError('Ministry button text must be a single line containing 1–80 characters.');
      return;
    }
    let validatedUrl: string | null = null;
    if (trimmedUrl.length > 0) {
      if (trimmedUrl.length > 2048) {
        setLocalError('Join a ministry URL must not exceed 2048 characters.');
        return;
      }
      try {
        const parsed = new URL(trimmedUrl);
        if (
          parsed.protocol !== 'https:' ||
          parsed.username !== '' ||
          parsed.password !== '' ||
          (parsed.port !== '' && parsed.port !== '443') ||
          parsed.hostname.length === 0
        ) {
          setLocalError(
            'Join a ministry URL must be a valid HTTPS URL without credentials or custom ports.',
          );
          return;
        }
        validatedUrl = parsed.toString();
      } catch {
        setLocalError('Join a ministry URL must be a valid HTTPS URL.');
        return;
      }
    }
    onSaveSettings({
      googleFormsUrl: validatedUrl,
      recruitmentButtonText: trimmedButtonText,
      lanEnabled,
      lanBindHost,
      lanPort: parsedPort,
      expectedRevision: settings.revision,
    });
  };

  const changePasscode = (event?: React.SyntheticEvent) => {
    event?.preventDefault();
    setLocalError(null);
    if (currentPasscode.length < 8 || newPasscode.length < 8) {
      setLocalError('Both passcodes must contain at least 8 characters.');
      return;
    }
    if (newPasscode !== confirmPasscode) {
      setLocalError('New passcodes do not match.');
      return;
    }
    onChangePasscode(currentPasscode, newPasscode);
    setCurrentPasscode('');
    setNewPasscode('');
    setConfirmPasscode('');
  };

  const connectCloud = (event?: React.SyntheticEvent) => {
    event?.preventDefault();
    setLocalError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !cloudPassword) {
      setLocalError('Enter the dedicated booth email and password.');
      return;
    }
    let formattedUrl = supabaseUrl.trim();
    if (
      formattedUrl &&
      !formattedUrl.startsWith('http://') &&
      !formattedUrl.startsWith('https://')
    ) {
      formattedUrl = `https://${formattedUrl}`;
    }
    onConnectCloud(
      trimmedEmail,
      cloudPassword,
      formattedUrl || null,
      supabasePublishableKey.trim() || null,
    );
  };

  const chooseCertificate = () => {
    setLocalError(null);
    if (!certificatePassphrase) {
      setLocalError('Enter the certificate passphrase before selecting the protected file.');
      return;
    }
    onChooseLanCertificate(certificatePassphrase);
    setCertificatePassphrase('');
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    headingRef.current?.focus({ preventScroll: true });
  }, [section]);
  const title = SETTINGS_SECTIONS.find(([id]) => id === section)?.[1];
  return (
    <div className="admin-settings" data-testid="admin-settings">
      <header className="settings-header">
        <h1 data-screen-heading tabIndex={-1} ref={headingRef}>
          {title}
        </h1>
        <select
          className="settings-picker"
          aria-label="Settings section"
          value={section}
          onChange={(event) => navigate(event.currentTarget.value as SettingsSection)}
        >
          {SETTINGS_SECTIONS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <div className="settings-refresh">
          {health && <span>Checked {formatTimestamp(health.camera.checkedAt)}</span>}
          <button
            aria-label="Refresh status"
            title="Refresh status"
            disabled={busy}
            onClick={onRefresh}
            type="button"
          >
            <ArrowClockwise aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </header>
      <div className="settings-scroll" ref={scrollRef}>
        {status ? (
          <Alert className="settings-banner settings-banner--success" role="status">
            {status}
          </Alert>
        ) : null}
        {(localError ?? error) ? (
          <Alert className="settings-banner settings-banner--error" role="alert">
            {localError ?? error}
          </Alert>
        ) : null}

        <div className="account-page">
          <section
            className="account-section"
            id="settings-overview"
            hidden={section !== 'overview'}
            aria-label="Overview"
          >
            <SettingsOverview
              settings={settings}
              health={health}
              printer={printerHealth ?? null}
              failures={failedJobs.length}
              busy={busy}
              error={Boolean(error)}
              openCamera={onOpenCameras}
              openFrame={onOpenFrameEditor}
              navigate={navigate}
            />
          </section>

          <section
            className="account-section"
            id="settings-capture"
            hidden={section !== 'capture'}
            aria-labelledby="settings-capture-label"
          >
            <h2 className="account-section__label" id="settings-capture-label" tabIndex={-1}>
              Capture
            </h2>
            <div className="account-section__body">
              <CaptureSettingsCard
                activeFrame={settings.activeFrame}
                busy={busy}
                capture={settings.capture}
                onOpenFrameEditor={onOpenFrameEditor}
                onSave={(input) => onSaveCaptureSettings?.(input)}
                revision={settings.revision}
              />
            </div>
          </section>

          <section
            className="account-section"
            id="settings-network"
            hidden={section !== 'network'}
            aria-labelledby="settings-network-label"
          >
            <h2 className="account-section__label" id="settings-network-label" tabIndex={-1}>
              Network
            </h2>
            <div className="account-section__body">
              <Form className="settings-card settings-form" noValidate onSubmit={saveSettings}>
                <div className="settings-card__title">
                  <LinkSimple aria-hidden="true" weight="bold" />
                  <div>
                    <h3>Network &amp; delivery</h3>
                    <p>Configure local network access for kiosk operations.</p>
                  </div>
                </div>
                <Fieldset className="lan-fieldset">
                  <FieldsetLegend>Trusted network access</FieldsetLegend>
                  <label className="switch-row">
                    <span>
                      <strong>Allow LAN admin access</strong>
                      <small>Off by default. Enable only on a trusted private network.</small>
                    </span>
                    <Switch checked={lanEnabled} onCheckedChange={setLanEnabled} />
                  </label>
                  <div className="two-field-grid">
                    <Field name="lan-bind-host">
                      <FieldLabel>Bind address</FieldLabel>
                      <Input
                        disabled={!lanEnabled}
                        onChange={(event) => setLanBindHost(event.target.value)}
                        type="text"
                        value={lanBindHost}
                      />
                    </Field>
                    <Field invalid={Boolean(localError?.includes('port'))} name="lan-port">
                      <FieldLabel>Port</FieldLabel>
                      <Input
                        disabled={!lanEnabled}
                        onChange={(event) => setLanPort(event.target.value)}
                        type="number"
                        value={lanPort}
                      />
                      <FieldError>{localError?.includes('port') ? localError : null}</FieldError>
                    </Field>
                  </div>
                  <p
                    className={`certificate-state ${settings.lan.tlsConfigured ? 'certificate-state--ok' : 'certificate-state--warning'}`}
                  >
                    <ShieldCheck aria-hidden="true" weight="bold" />
                    {settings.lan.tlsConfigured
                      ? 'TLS certificate configured'
                      : 'TLS certificate required before LAN access'}
                  </p>
                  <Field name="certificate-passphrase">
                    <FieldLabel>Certificate passphrase</FieldLabel>
                    <div className="certificate-actions">
                      <Input
                        autoComplete="new-password"
                        onChange={(event) => setCertificatePassphrase(event.target.value)}
                        placeholder="Used once to import the certificate"
                        type="password"
                        value={certificatePassphrase}
                      />
                      <Button
                        disabled={busy}
                        icon={<FileLock aria-hidden="true" weight="bold" />}
                        onClick={chooseCertificate}
                        variant="secondary"
                      >
                        Choose certificate
                      </Button>
                    </div>
                    <FieldDescription>
                      Used once to import the protected certificate.
                    </FieldDescription>
                  </Field>
                </Fieldset>
                <Fieldset className="lan-fieldset">
                  <FieldsetLegend>Recruitment action</FieldsetLegend>
                  <Field
                    invalid={Boolean(localError?.includes('button text'))}
                    name="recruitment-button-text"
                  >
                    <FieldLabel>Recruitment button text</FieldLabel>
                    <Input
                      maxLength={80}
                      onChange={(event) => setRecruitmentButtonText(event.target.value)}
                      placeholder="Join a ministry"
                      required
                      type="text"
                      value={recruitmentButtonText}
                    />
                    <FieldDescription>
                      Required single-line label shown on guest download pages (maximum 80
                      characters).
                    </FieldDescription>
                    {localError?.includes('button text') ? (
                      <FieldError>{localError}</FieldError>
                    ) : null}
                  </Field>
                  <Field invalid={Boolean(localError?.includes('URL'))} name="google-forms-url">
                    <FieldLabel>Join a ministry URL</FieldLabel>
                    <Input
                      onChange={(event) => setGoogleFormsUrl(event.target.value)}
                      placeholder="https://volunteer-management.ccf.org.ph/recruitment/form"
                      type="url"
                      value={googleFormsUrl}
                    />
                    <FieldDescription>
                      Destination URL for the &quot;Join a ministry&quot; link on guest download
                      pages (must be HTTPS). Leave blank for default.
                    </FieldDescription>
                    {localError?.includes('URL') ? <FieldError>{localError}</FieldError> : null}
                  </Field>
                </Fieldset>
                <Button
                  icon={<CheckCircle aria-hidden="true" weight="bold" />}
                  loading={busy}
                  type="submit"
                >
                  Save settings
                </Button>
              </Form>
            </div>
          </section>

          <section
            className="account-section"
            id="settings-displays"
            hidden={section !== 'displays'}
            aria-labelledby="settings-displays-label"
          >
            <h2 className="account-section__label" id="settings-displays-label" tabIndex={-1}>
              Displays
            </h2>
            <div className="account-section__body">
              <Form className="settings-card settings-form" onSubmit={handleSaveDualDisplay}>
                <div className="settings-card__title">
                  <Desktop aria-hidden="true" weight="bold" />
                  <div>
                    <h3>Screen 2 and QR delivery</h3>
                    <p>
                      Screen 1 takes photos. Screen 2 shows live view during capture and yields to
                      active QR timers.
                    </p>
                  </div>
                </div>
                <div className="displays-monitor-status" data-testid="displays-monitor-status">
                  <div className="displays-monitor-status__top">
                    <strong>Second monitor status</strong>
                    <span
                      className={`health-state health-state--${
                        displays.length >= 2
                          ? dualMode === 'disabled'
                            ? 'unconfigured'
                            : 'healthy'
                          : dualMode === 'enabled'
                            ? 'degraded'
                            : 'unconfigured'
                      }`}
                    >
                      {displays.length >= 2
                        ? dualMode === 'disabled'
                          ? '2nd monitor connected (disabled)'
                          : '2nd monitor connected'
                        : 'No second monitor connected'}
                    </span>
                  </div>
                  {displays.length > 0 ? (
                    <ul className="displays-monitor-status__list">
                      {displays.map((display) => (
                        <li key={display.id}>
                          {display.label}
                          {display.isPrimary ? ' · Primary' : ' · Secondary'}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="displays-monitor-status__list">
                      Display details unavailable.
                    </span>
                  )}
                </div>
                <Field name="dual-mode">
                  <FieldLabel>Dual display mode</FieldLabel>
                  <Select
                    items={[
                      { label: 'Automatic with two displays', value: 'auto' },
                      { label: 'Always on', value: 'enabled' },
                      { label: 'Single display', value: 'disabled' },
                    ]}
                    value={dualMode}
                    onValueChange={(value) => value !== null && setDualMode(value)}
                  >
                    <SelectTrigger aria-label="Dual display mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {(['auto', 'enabled', 'disabled'] as const).map((value) => (
                        <SelectItem key={value} value={value}>
                          {value === 'auto'
                            ? 'Automatic with two displays'
                            : value === 'enabled'
                              ? 'Always on'
                              : 'Single display'}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>
                <Field name="qr-timeout">
                  <FieldLabel>QR auto-dismiss duration</FieldLabel>
                  <Select
                    items={[30, 45, 60, 90].map((value) => ({ label: `${value} seconds`, value }))}
                    value={qrDismissSeconds}
                    onValueChange={(value) => value !== null && setQrDismissSeconds(value)}
                  >
                    <SelectTrigger aria-label="QR auto-dismiss duration">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup>
                      {[30, 45, 60, 90].map((value) => (
                        <SelectItem key={value} value={value}>
                          {value} seconds{value === 45 ? ' (Default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>
                <div className="two-field-grid">
                  <Button
                    disabled={busy || displays.length < 2}
                    icon={<ArrowsLeftRight aria-hidden="true" weight="bold" />}
                    loading={busy}
                    onClick={handleSwap}
                    type="button"
                    variant="secondary"
                  >
                    Swap displays
                  </Button>
                  <Button
                    icon={<CheckCircle aria-hidden="true" weight="bold" />}
                    loading={busy}
                    type="submit"
                  >
                    Save displays
                  </Button>
                </div>
              </Form>
            </div>
          </section>

          <section
            className="account-section"
            id="settings-printer"
            hidden={section !== 'printer'}
            aria-labelledby="settings-printer-label"
          >
            <h2 className="account-section__label" id="settings-printer-label" tabIndex={-1}>
              Printer
            </h2>
            <div className="account-section__body">
              <PrinterSettingsCard />
            </div>
          </section>

          <section
            className="account-section"
            id="settings-google"
            hidden={section !== 'google'}
            aria-labelledby="settings-google-label"
          >
            <h2 className="account-section__label" id="settings-google-label" tabIndex={-1}>
              Google Photos
            </h2>
            <div className="account-section__body">
              <Form className="settings-card settings-form" onSubmit={handleSaveGooglePhotos}>
                <div className="settings-card__title">
                  <Images aria-hidden="true" weight="bold" />
                  <div>
                    <h3>Shared album sync</h3>
                    <p>Live stream completed photos into an active Google Photos shared album.</p>
                  </div>
                </div>

                <Field className="form-toggle" name="google-photos-enabled">
                  <label className="switch-row">
                    <span>
                      <strong>Enable Google Photos live sync</strong>
                      <small>
                        Applies to this laptop only. Completed photos upload to this laptop&apos;s
                        target album.
                      </small>
                    </span>
                    <Switch
                      checked={googlePhotosEnabled}
                      onCheckedChange={(checked) => {
                        setGooglePhotosEnabled(checked);
                        void persistGooglePhotosConfig({ enabled: checked });
                      }}
                    />
                  </label>
                </Field>

                {googlePhotosEnabled && !googlePhotosAlbumId.trim() ? (
                  <Alert variant="warning" style={{ marginTop: '0.25rem' }}>
                    Live sync is enabled on this laptop, but no target album is selected yet. Create
                    or pick an album below so new photos sync.
                  </Alert>
                ) : null}

                <Field name="google-account-auth">
                  <FieldLabel>Google Account Authorization</FieldLabel>
                  <div className="two-field-grid">
                    {googlePhotosEmail ? (
                      <div className="google-account-chip">
                        <CheckCircle aria-hidden="true" />
                        <span>{googlePhotosEmail}</span>
                      </div>
                    ) : (
                      <Button
                        icon={<Cloud aria-hidden="true" weight="bold" />}
                        onClick={handleConnectGoogleOAuth}
                        type="button"
                        variant="secondary"
                      >
                        Authorize Google Account
                      </Button>
                    )}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                      {googlePhotosEmail ? (
                        <>
                          <Button
                            icon={<Cloud aria-hidden="true" weight="bold" />}
                            onClick={handleConnectGoogleOAuth}
                            type="button"
                            variant={!hasRefreshToken || !authValid ? 'default' : 'secondary'}
                          >
                            Re-authorize
                          </Button>
                          <Button
                            disabled={googleActionBusy !== null}
                            icon={<Trash aria-hidden="true" weight="bold" />}
                            loading={googleActionBusy === 'disconnect'}
                            onClick={handleDisconnectGoogle}
                            type="button"
                            variant="secondary"
                          >
                            Disconnect
                          </Button>
                        </>
                      ) : null}
                      <Button
                        disabled={googleActionBusy !== null}
                        icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                        loading={googleActionBusy === 'check-auth'}
                        onClick={() => void fetchGoogleStatus(true)}
                        type="button"
                        variant="secondary"
                      >
                        Check Auth Status
                      </Button>
                    </div>
                  </div>
                  <FieldDescription>
                    Shared across all booths using this cloud account. Disconnecting revokes sync
                    for every booth.
                  </FieldDescription>
                </Field>

                {!hasCredentials ? (
                  <Alert variant="error" style={{ marginTop: '0.5rem' }}>
                    Google OAuth secrets are missing in Supabase Edge Functions. Please set{' '}
                    <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in Supabase
                    Secrets.
                  </Alert>
                ) : null}

                {googlePhotosEmail && (!hasRefreshToken || !authValid) ? (
                  <Alert variant="error" style={{ marginTop: '0.5rem' }}>
                    {authError
                      ? `Google Photos authorization needs attention: ${authError} Click `
                      : 'Google Photos authorization expired or offline sync permissions are missing. Click '}
                    <strong>Re-authorize</strong> to restore album creation, browsing, and sync.
                  </Alert>
                ) : null}

                <Field name="create-new-album">
                  <FieldLabel>Create new shared event album (Recommended)</FieldLabel>
                  <div className="two-field-grid">
                    <Input
                      type="text"
                      placeholder="e.g. Celebration 2026"
                      value={newAlbumTitle}
                      onChange={(e) => setNewAlbumTitle(e.target.value)}
                    />
                    <Button
                      disabled={googleActionBusy !== null}
                      icon={<Images aria-hidden="true" weight="bold" />}
                      loading={googleActionBusy === 'create'}
                      onClick={handleCreateAlbum}
                      type="button"
                    >
                      Create &amp; Select
                    </Button>
                  </div>
                  <FieldDescription>
                    Creates a dedicated album in Google Photos and sets it as this laptop&apos;s
                    live sync target.
                  </FieldDescription>
                </Field>

                <Alert variant="info" style={{ marginTop: '0.25rem', fontSize: '0.85rem' }}>
                  <strong>Google Photos Integration Policy:</strong> Google Photos API requires the
                  album to be created through the Photobooth so captured photos can be automatically
                  streamed into it during the event.
                </Alert>

                <Field name="google-album-url">
                  <FieldLabel>Or link existing photobooth-created album URL / ID</FieldLabel>
                  <div className="two-field-grid">
                    <Input
                      type="text"
                      placeholder="https://photos.google.com/lr/album/..."
                      value={googlePhotosShareUrl}
                      onChange={(e) => setGooglePhotosShareUrl(e.target.value)}
                    />
                    <Button
                      disabled={googleActionBusy !== null}
                      icon={<LinkSimple aria-hidden="true" weight="bold" />}
                      loading={googleActionBusy === 'resolve'}
                      onClick={handleResolveAlbum}
                      type="button"
                      variant="secondary"
                    >
                      Resolve Link
                    </Button>
                  </div>
                </Field>

                {availableAlbums.length > 0 ? (
                  <Field name="select-existing-album">
                    <FieldLabel>Pick from your Photobooth Google Photos albums</FieldLabel>
                    <div className="album-picker">
                      {availableAlbums.map((alb) => (
                        <button
                          key={alb.id}
                          type="button"
                          onClick={() => {
                            setGooglePhotosAlbumId(alb.id);
                            setGooglePhotosAlbumTitle(alb.title);
                            if (alb.shareUrl) setGooglePhotosShareUrl(alb.shareUrl);
                            setGoogleFeedback(`Selected album: ${alb.title}`);
                            void persistGooglePhotosConfig({
                              albumId: alb.id,
                              albumTitle: alb.title,
                              albumShareUrl: alb.shareUrl ?? googlePhotosShareUrl,
                            });
                          }}
                          className={`album-picker__item${
                            googlePhotosAlbumId === alb.id ? ' is-selected' : ''
                          }`}
                        >
                          <strong>{alb.title}</strong>{' '}
                          {alb.shareUrl ? (
                            <span className="album-picker__url">({alb.shareUrl})</span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </Field>
                ) : null}
                <div style={{ marginTop: '0.25rem' }}>
                  <Button
                    disabled={googleActionBusy !== null}
                    icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                    loading={googleActionBusy === 'browse'}
                    onClick={handleLoadAlbums}
                    type="button"
                    variant="secondary"
                  >
                    {availableAlbums.length > 0
                      ? 'Refresh Google Albums'
                      : 'Browse My Google Albums'}
                  </Button>
                </div>

                {googlePhotosAlbumTitle ? (
                  <div className="info-banner" style={{ marginTop: '0.75rem' }}>
                    <CheckCircle aria-hidden="true" weight="bold" />
                    <span>
                      Active Target Album (this laptop): <strong>{googlePhotosAlbumTitle}</strong>
                    </span>
                  </div>
                ) : null}

                <div className="operator-share-hub">
                  <h4 className="operator-share-hub__title">Sync operations and verification</h4>
                  <div className="two-field-grid">
                    {googlePhotosShareUrl ? (
                      <>
                        <Button
                          icon={<Copy aria-hidden="true" weight="bold" />}
                          onClick={handleCopyAlbumLink}
                          type="button"
                          variant="secondary"
                        >
                          {copiedLink ? 'Copied to Clipboard!' : 'Copy Guest Album Link'}
                        </Button>
                        <Button
                          icon={<ArrowSquareOut aria-hidden="true" weight="bold" />}
                          onClick={handleOpenAlbumInBrowser}
                          type="button"
                          variant="secondary"
                        >
                          Open in Browser
                        </Button>
                      </>
                    ) : null}
                    <Button
                      disabled={googleActionBusy !== null}
                      icon={<PaperPlaneTilt aria-hidden="true" weight="bold" />}
                      loading={googleActionBusy === 'test'}
                      onClick={handleTestGoogleUpload}
                      type="button"
                      variant="secondary"
                    >
                      Send Test Photo
                    </Button>
                    <Button
                      disabled={googleActionBusy !== null}
                      icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                      loading={googleActionBusy === 'sync'}
                      onClick={handleSyncNow}
                      type="button"
                      variant="secondary"
                    >
                      Sync Pending Now
                    </Button>
                  </div>
                </div>

                <div className="retention-values" style={{ marginTop: '1rem' }}>
                  <div>
                    <strong>{googleStats.syncedCount}</strong>
                    <span>Synced Photos</span>
                  </div>
                  <div>
                    <strong>{googleStats.pendingCount}</strong>
                    <span>Pending</span>
                  </div>
                  <div>
                    <strong>{googleStats.failedCount}</strong>
                    <span>Failed</span>
                  </div>
                </div>

                {googleFeedback ? (
                  <p className="google-feedback" role="status">
                    {googleFeedback}
                  </p>
                ) : null}

                <Button
                  icon={<CheckCircle aria-hidden="true" weight="bold" />}
                  loading={busy}
                  type="submit"
                >
                  Save Google Photos Config
                </Button>
              </Form>
            </div>
          </section>

          <section
            className="account-section"
            id="settings-queue"
            hidden={section !== 'queue'}
            aria-labelledby="settings-queue-label"
          >
            <h2 className="account-section__label" id="settings-queue-label" tabIndex={-1}>
              Upload queue
            </h2>
            <div className="account-section__body">
              <div className="settings-section">
                <div className="settings-section__heading settings-section__heading--inline">
                  <div>
                    <h3 id="queue-title">Upload queue</h3>
                    <p>
                      {failedJobs.length === 0
                        ? 'No failed or local-only uploads need attention.'
                        : `${failedJobs.length} failed ${failedJobs.length === 1 ? 'photo needs' : 'photos need'} cloud upload.`}
                    </p>
                  </div>
                  <div className="upload-queue__actions">
                    {failedJobs.length > 1 ? (
                      <Button
                        icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                        loading={busy}
                        onClick={() => failedJobs.forEach((job) => onRetryJob?.(job.id))}
                        type="button"
                        variant="secondary"
                      >
                        Retry all failed
                      </Button>
                    ) : null}
                    <span className="telemetry-counter">{queueJobs.length} pending / failed</span>
                  </div>
                </div>
                <div className="upload-list">
                  {queueJobs.length === 0 ? (
                    <div className="empty-queue">
                      <Cloud aria-hidden="true" weight="bold" />
                      <strong>The queue is clear</strong>
                      <span>
                        Locally saved or failed uploads that have not reached the cloud will appear
                        here.
                      </span>
                    </div>
                  ) : (
                    queueJobs.map((job) => (
                      <article className="upload-job" key={job.id}>
                        <div className="upload-job__state">
                          {job.previewUrl ? (
                            <RetryImage
                              alt={
                                job.frameName
                                  ? `${job.frameName} photo preview`
                                  : 'Failed upload photo preview'
                              }
                              className="upload-job__thumb"
                              src={job.previewUrl}
                            />
                          ) : (
                            <Cloud aria-hidden="true" weight="bold" />
                          )}
                          <div>
                            <strong>{job.frameName ?? jobLabel(job)}</strong>
                            <span>
                              {jobLabel(job)} · Attempt {job.attemptCount}
                            </span>
                          </div>
                        </div>
                        <div className="upload-job__timing">
                          <span>Captured {formatTimestamp(job.capturedAt ?? job.createdAt)}</span>
                          {job.lastErrorMessage ? (
                            <small className="upload-job__error">{job.lastErrorMessage}</small>
                          ) : null}
                          {job.nextAttemptAt ? (
                            <small>Next try {formatTimestamp(job.nextAttemptAt)}</small>
                          ) : null}
                        </div>
                        {job.state === 'failed' ? (
                          <Button
                            icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                            loading={busy}
                            onClick={() => onRetryJob?.(job.id)}
                            variant="secondary"
                          >
                            Retry upload
                          </Button>
                        ) : (
                          <Badge
                            className={`job-state job-state--${job.state}`}
                            variant={JOB_BADGE_VARIANT[job.state]}
                          >
                            {jobLabel(job)}
                          </Badge>
                        )}
                      </article>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>

          <section
            className="account-section"
            id="settings-security"
            hidden={section !== 'security'}
            aria-labelledby="settings-security-label"
          >
            <h2 className="account-section__label" id="settings-security-label" tabIndex={-1}>
              Security &amp; Cloud
            </h2>
            <div className="account-section__body">
              <section
                className="settings-section settings-section--split"
                aria-label="Secure booth access"
              >
                <Form className="settings-card settings-form" noValidate onSubmit={changePasscode}>
                  <div className="settings-card__title">
                    <Key aria-hidden="true" weight="bold" />
                    <div>
                      <h3>Change passcode</h3>
                      <p>Use at least 8 characters for the shared operator passcode.</p>
                    </div>
                  </div>
                  <Field name="current-passcode">
                    <FieldLabel>Current passcode</FieldLabel>
                    <Input
                      autoComplete="current-password"
                      maxLength={64}
                      minLength={8}
                      onChange={(event) => setCurrentPasscode(event.target.value)}
                      type="password"
                      value={currentPasscode}
                    />
                  </Field>
                  <div className="two-field-grid">
                    <Field name="new-passcode">
                      <FieldLabel>New passcode</FieldLabel>
                      <Input
                        autoComplete="new-password"
                        maxLength={64}
                        minLength={8}
                        onChange={(event) => setNewPasscode(event.target.value)}
                        type="password"
                        value={newPasscode}
                      />
                    </Field>
                    <Field name="confirm-passcode">
                      <FieldLabel>Confirm passcode</FieldLabel>
                      <Input
                        autoComplete="new-password"
                        maxLength={64}
                        minLength={8}
                        onChange={(event) => setConfirmPasscode(event.target.value)}
                        type="password"
                        value={confirmPasscode}
                      />
                    </Field>
                  </div>
                  <Button
                    icon={<LockKey aria-hidden="true" weight="bold" />}
                    loading={busy}
                    type="submit"
                  >
                    Change passcode
                  </Button>
                </Form>

                <Form className="settings-card settings-form" noValidate onSubmit={connectCloud}>
                  <div className="settings-card__header-row">
                    <div className="settings-card__title">
                      <WifiHigh aria-hidden="true" weight="bold" />
                      <div>
                        <h3>Cloud connection</h3>
                        <p>
                          {cloudHealthy
                            ? 'Cloud delivery is healthy and ready to process uploads.'
                            : 'Connect the dedicated booth account to enable cloud QR delivery.'}
                        </p>
                      </div>
                    </div>
                    {health?.cloud ? (
                      <span className={`health-state health-state--${health.cloud.state}`}>
                        {health.cloud.state === 'unconfigured'
                          ? 'Not set up'
                          : health.cloud.state.charAt(0).toUpperCase() +
                            health.cloud.state.slice(1)}
                      </span>
                    ) : null}
                  </div>
                  {cloudDegraded ? (
                    <Alert role="alert" variant="warning">
                      {health.cloud.code === 'cloud_auth_expired'
                        ? 'Cloud session token expired. Re-enter the booth account credentials below to reconnect.'
                        : health.cloud.code === 'cloud_offline'
                          ? health.cloud.message
                          : 'Cloud delivery is degraded. Reconnect the dedicated booth account below to resume cloud uploads.'}
                    </Alert>
                  ) : null}
                  <Field name="supabase-url">
                    <FieldLabel>Supabase project URL</FieldLabel>
                    <Input
                      onChange={(event) => setSupabaseUrl(event.target.value)}
                      placeholder="https://<project-ref>.supabase.co"
                      type="url"
                      value={supabaseUrl}
                    />
                  </Field>
                  <Field name="supabase-key">
                    <FieldLabel>Supabase publishable / anon key</FieldLabel>
                    <div className="cloud-secret-field">
                      <Input
                        onChange={(event) => setSupabasePublishableKey(event.target.value)}
                        placeholder="sb_publishable_... or anon key"
                        type={cloudHealthy && showPublishableKey ? 'text' : 'password'}
                        value={supabasePublishableKey}
                      />
                      {cloudHealthy && supabasePublishableKey ? (
                        <Button
                          aria-label={
                            showPublishableKey ? 'Hide publishable key' : 'Show publishable key'
                          }
                          className="password-field__toggle"
                          onClick={() => setShowPublishableKey((visible) => !visible)}
                          size="icon"
                          type="button"
                          variant="ghost"
                        >
                          {showPublishableKey ? (
                            <EyeSlash aria-hidden="true" size={18} weight="bold" />
                          ) : (
                            <Eye aria-hidden="true" size={18} weight="bold" />
                          )}
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                  <Field name="booth-email">
                    <FieldLabel>Booth account email</FieldLabel>
                    <Input
                      autoComplete="username"
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="booth@example.com"
                      type="email"
                      value={email}
                    />
                  </Field>
                  <Field name="booth-cloud-password">
                    <FieldLabel>Booth account password</FieldLabel>
                    <div className="cloud-secret-field">
                      <Input
                        autoComplete="current-password"
                        onChange={(event) => setCloudPassword(event.target.value)}
                        type={cloudHealthy && showCloudPassword ? 'text' : 'password'}
                        value={cloudPassword}
                      />
                      {cloudHealthy && cloudPassword ? (
                        <Button
                          aria-label={
                            showCloudPassword ? 'Hide booth password' : 'Show booth password'
                          }
                          className="password-field__toggle"
                          onClick={() => setShowCloudPassword((visible) => !visible)}
                          size="icon"
                          type="button"
                          variant="ghost"
                        >
                          {showCloudPassword ? (
                            <EyeSlash aria-hidden="true" size={18} weight="bold" />
                          ) : (
                            <Eye aria-hidden="true" size={18} weight="bold" />
                          )}
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                  <Button
                    icon={<ShieldCheck aria-hidden="true" weight="bold" />}
                    loading={busy}
                    type="submit"
                  >
                    Connect cloud
                  </Button>
                </Form>
              </section>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

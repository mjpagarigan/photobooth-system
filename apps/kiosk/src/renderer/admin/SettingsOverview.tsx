import type { ReactNode } from 'react';
import {
  Camera,
  CaretRight,
  CheckCircle,
  Cloud,
  CloudArrowUp,
  Database,
  Desktop,
  FileLock,
  FrameCorners,
  Images,
  Info,
  Printer,
  VideoCamera,
  WarningCircle,
} from '@grace-booth/ui';
import type { AdminHealth, AdminSettings, PrinterHealth } from '@grace-booth/shared';
import { isPrinterReady } from '../hooks/usePrinterHealth';

type OverviewProps = {
  settings: AdminSettings;
  health: AdminHealth | null;
  printer: PrinterHealth | null;
  failures: number;
  busy: boolean;
  error: boolean;
  openCamera: (() => void) | undefined;
  openFrame: (() => void) | undefined;
  navigate: (id: 'printer' | 'capture' | 'security' | 'queue' | 'google' | 'displays') => void;
};

function Row({
  icon,
  label,
  detail,
  value,
  onClick,
  action,
}: {
  icon: ReactNode;
  label: string;
  detail?: string | undefined;
  value?: ReactNode;
  onClick?: (() => void) | undefined;
  action?: string;
}) {
  const content = (
    <>
      <span aria-hidden="true" className="preference-icon">
        {icon}
      </span>
      <span className="preference-copy">
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </span>
      {value && <span className="preference-value">{value}</span>}
      {onClick && <CaretRight aria-hidden="true" />}
    </>
  );
  return onClick ? (
    <button className="preference-row" type="button" onClick={onClick} title={action}>
      {content}
    </button>
  ) : (
    <div className="preference-row">{content}</div>
  );
}

function State({ state, label }: { state: string; label?: string | undefined }) {
  const text = state === 'unconfigured' ? 'Not set up' : state.replaceAll('_', ' ');
  return (
    <span className={`health-state health-state--${state}`}>
      {label ?? text.charAt(0).toUpperCase() + text.slice(1)}
    </span>
  );
}

export function SettingsOverview({
  settings,
  health,
  printer,
  failures,
  busy,
  error,
  openCamera,
  openFrame,
  navigate,
}: OverviewProps) {
  const { activeFrame, capture, cameraAdapter, cameraResolution } = settings;
  const camera = {
    nikon: 'Nikon DSLR (USB)',
    sony: 'Sony A7 Mirrorless',
    mock: 'Mock Camera',
    webcam: 'Webcam',
    internal_webcam: 'Internal webcam',
  }[cameraAdapter];
  const cameraInfo = `${camera} · ${cameraResolution}`;
  const printerState = printer?.status ?? health?.printer?.state;
  const printerIssue = printer
    ? printer.attentionCount > 0 || (printer.status !== 'unconfigured' && !isPrinterReady(printer))
    : printerState === 'degraded' || printerState === 'unavailable';
  const issues: string[] = [];
  if (!activeFrame) issues.push('Add a frame in Frame editor before starting a session.');
  if (health && health.camera.state !== 'healthy')
    issues.push('Open Camera to check the preview and input.');
  if (printerIssue) issues.push('Open Printer to review the device and print jobs.');
  if (health && health.cloud.state !== 'healthy')
    issues.push('Check the cloud connection in Security & Cloud.');
  if (
    health?.googlePhotos &&
    (health.googlePhotos.state === 'degraded' || health.googlePhotos.state === 'unavailable')
  )
    issues.push('Check Google Photos authorization and album sync.');
  if (
    health?.displays &&
    (health.displays.state === 'degraded' || health.displays.state === 'unavailable')
  )
    issues.push('Check Displays settings for the second monitor.');
  if (health && health.database.state !== 'healthy')
    issues.push('Review the database check under Diagnostics.');
  if (health && health.encryption.state !== 'healthy')
    issues.push('Review the encryption check under Diagnostics.');
  if (failures) issues.push('Open the upload queue to retry failed deliveries.');

  const checking = busy && !health;
  const uncertain = !health || error;
  const count = issues.length;
  const Icon = count ? WarningCircle : uncertain ? Info : CheckCircle;
  let summary = 'All checks passed';
  let detail =
    cameraAdapter === 'mock'
      ? 'Simulated camera in use.'
      : 'No issues reported by the services below.';
  if (!printerState) {
    summary = 'Core checks passed';
    detail = 'Printer status is unknown. Open Printer to check the device.';
  }
  if (error) {
    summary = 'Check the latest status';
    detail = 'Refresh before relying on these results.';
  }
  if (issues[0]) {
    summary = `${count} ${count === 1 ? 'system needs' : 'systems need'} attention`;
    detail = issues[0];
  }
  if (!health) {
    summary = checking ? 'Checking system status…' : 'Status unavailable';
    detail = checking
      ? 'Waiting for results from the booth.'
      : 'Refresh status to check this booth.';
  }
  const state = (service?: AdminHealth['camera']) => (
    <State state={service?.state ?? (checking ? 'checking' : 'unknown')} />
  );
  const diagnosticsIssue =
    health && (health.database.state !== 'healthy' || health.encryption.state !== 'healthy');

  return (
    <div className="ops-overview">
      <div
        className={`health-summary ${count ? 'needs-attention' : uncertain ? 'is-unknown' : ''}`}
        aria-live="polite"
      >
        <Icon aria-hidden="true" />
        <div>
          <h2>{summary}</h2>
          <p>{detail}</p>
        </div>
      </div>
      <section className="preference-group" aria-labelledby="health-title">
        <h2 id="health-title">System status</h2>
        <div className="preference-list">
          <Row
            icon={<Camera />}
            label="Camera"
            onClick={openCamera}
            action="Configure camera and test feed"
            detail={
              health && health.camera.state !== 'healthy' ? health.camera.message : cameraInfo
            }
            value={state(health?.camera)}
          />
          <Row
            icon={<Printer />}
            label="4R printer"
            onClick={() => navigate('printer')}
            action="Go to printer settings"
            detail={
              printer?.attentionCount
                ? `Print jobs needing review: ${printer.attentionCount}`
                : (printer?.message ?? health?.printer?.message)
            }
            value={
              printer?.attentionCount ? (
                <State state="degraded" label="Review" />
              ) : (
                <State state={printerState ?? 'unknown'} />
              )
            }
          />
          <Row
            icon={<Cloud />}
            label="Cloud delivery"
            onClick={() => navigate('security')}
            detail={health?.cloud.message}
            value={state(health?.cloud)}
          />
          <Row
            icon={<Images />}
            label="Google Photos"
            onClick={() => navigate('google')}
            action="Go to Google Photos settings"
            detail={health?.googlePhotos?.message}
            value={state(health?.googlePhotos)}
          />
          <Row
            icon={<Desktop />}
            label="Displays"
            onClick={() => navigate('displays')}
            action="Go to display settings"
            detail={health?.displays?.message}
            value={
              health?.displays ? (
                <State
                  state={health.displays.state}
                  label={
                    health.displays.state === 'healthy'
                      ? '2nd monitor'
                      : health.displays.code === 'single_display'
                        ? 'Single screen'
                        : health.displays.code === 'dual_display_disabled'
                          ? 'Single mode'
                          : undefined
                  }
                />
              ) : (
                state(health?.displays)
              )
            }
          />
          <Row
            icon={<CloudArrowUp />}
            label="Upload queue"
            onClick={() => navigate('queue')}
            value={
              failures ? (
                <State state="degraded" label={`${failures} failed`} />
              ) : (
                'No failed uploads'
              )
            }
          />
          <details key={String(Boolean(diagnosticsIssue))} open={Boolean(diagnosticsIssue)}>
            <summary className="preference-row">
              <span className="preference-icon">
                <Database aria-hidden="true" />
              </span>
              <span className="preference-copy">
                <strong>Diagnostics</strong>
              </span>
              <span className="preference-value">
                {diagnosticsIssue ? 'Needs attention' : 'Database & encryption'}
              </span>
              <CaretRight aria-hidden="true" />
            </summary>
            <Row
              icon={<Database />}
              label="Database"
              detail={health?.database.message}
              value={state(health?.database)}
            />
            <Row
              icon={<FileLock />}
              label="Encryption"
              detail={health?.encryption.message}
              value={state(health?.encryption)}
            />
          </details>
        </div>
      </section>
      <section className="preference-group" aria-labelledby="booth-title">
        <h2 id="booth-title">Booth setup</h2>
        <div className="preference-list">
          <Row
            icon={<FrameCorners />}
            label="Active frame"
            onClick={openFrame}
            value={
              activeFrame
                ? `${activeFrame.name} (${activeFrame.slots.length} ${activeFrame.slots.length === 1 ? 'slot' : 'slots'})`
                : 'None configured'
            }
          />
          <Row
            icon={<VideoCamera />}
            label="Capture"
            onClick={() => navigate('capture')}
            value={`${capture.reviewMode === 'per_shot' ? 'Review every photo' : 'Continuous shooting'} · ${capture.countdownSeconds}s countdown`}
          />
          <Row
            icon={<FileLock />}
            label="Retention"
            value={`Photos ${settings.localRetentionDays} days · Links ${settings.cloudRetentionDays} days`}
          />
        </div>
      </section>
    </div>
  );
}

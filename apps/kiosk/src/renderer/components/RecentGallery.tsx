import {
  ArrowClockwise,
  CloudArrowUp,
  Images,
  MagnifyingGlassPlus,
  QrCode,
  X,
} from '@grace-booth/ui';
import { useMemo, useState } from 'react';

import type { GalleryItem, GalleryUploadStatus, UploadJobSummary } from '@grace-booth/shared';
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Skeleton,
  type DialogTone,
} from '@grace-booth/ui';

import { RetryImage } from './DeliveryImage';
import { ReprintControl } from './Printing';

type RecentGalleryProps = {
  items: GalleryItem[];
  busy?: boolean | undefined;
  error?: string | null | undefined;
  operator?: boolean | undefined;
  jobs?: UploadJobSummary[] | undefined;
  onRetryJob?: ((jobId: string) => void) | undefined;
  onRepairCloudPhoto?: ((sessionId: string) => void) | undefined;
  repairingSessionId?: string | null | undefined;
  /** Shows Reprint on 4R photos when this booth can print. */
  printing?: boolean | undefined;
  tone?: DialogTone;
  onClose: () => void;
};

const STATUS_LABEL: Record<GalleryUploadStatus, string> = {
  pending: 'Pending upload',
  uploaded: 'Uploaded',
  failed: 'Upload failed',
  'local-receipt': 'Local receipt',
  unavailable: 'Cloud copy unavailable',
  'verification-failed': 'Availability check failed',
};

export function RecentGallery({
  items,
  busy = false,
  error,
  operator = false,
  jobs = [],
  onRetryJob,
  onRepairCloudPhoto,
  repairingSessionId = null,
  printing = false,
  tone = 'light',
  onClose,
}: RecentGalleryProps) {
  const [detailSessionId, setDetailSessionId] = useState<string | null>(null);

  const jobsBySessionId = useMemo(() => new Map(jobs.map((job) => [job.sessionId, job])), [jobs]);

  const detailItem = detailSessionId
    ? (items.find((item) => item.sessionId === detailSessionId) ?? null)
    : null;
  const detailJob = detailItem ? (jobsBySessionId.get(detailItem.sessionId) ?? null) : null;

  const content = (
    <section
      className={`recent-gallery${operator ? ' recent-gallery--operator' : ''}`}
      aria-label="Recently captured photos"
      data-testid="recent-gallery"
    >
      {!operator ? (
        <header className="recent-gallery__header">
          <h2>Recent photos</h2>
          <Button
            aria-label="Close recent photos"
            className="recent-gallery__close"
            onClick={onClose}
            size="icon"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" weight="bold" />
          </Button>
        </header>
      ) : null}

      {busy && items.length === 0 ? (
        <div className="recent-gallery__loading" role="status">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <span className="sr-only">Loading recent photos…</span>
        </div>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {!busy && !error && items.length === 0 ? (
        <div className="recent-gallery__empty">
          <p className="recent-gallery__empty-title">No photos today yet.</p>
          <p>Finished photos captured today on this booth appear here.</p>
        </div>
      ) : null}

      <div className="recent-gallery__grid" data-testid="recent-gallery-grid">
        {items.map((item, index) => {
          const job = operator ? (jobsBySessionId.get(item.sessionId) ?? null) : null;
          return (
            <article
              className={`gallery-tile${operator ? ' gallery-tile--operator' : ''}`}
              data-testid={`gallery-item-${index + 1}`}
              key={item.sessionId}
            >
              <button
                aria-label={`View photo captured at ${formatTimestamp(item.metadata.capturedAt)}`}
                className="gallery-tile__open"
                onClick={() => setDetailSessionId(item.sessionId)}
                type="button"
              >
                <div className="gallery-tile__preview-container">
                  <RetryImage
                    fallback={<span>Open full photo</span>}
                    alt={`Photo captured at ${formatTimestamp(item.metadata.capturedAt)}`}
                    className="gallery-tile__preview"
                    decoding="async"
                    draggable="false"
                    loading={item.previewUrl.startsWith('data:') ? 'eager' : 'lazy'}
                    src={item.previewUrl}
                  />
                  <span className="gallery-tile__zoom-badge" aria-hidden="true">
                    <MagnifyingGlassPlus weight="bold" />
                  </span>
                </div>
              </button>

              <div className="gallery-tile__summary">
                <span className="gallery-tile__captured">
                  {formatTimestamp(item.metadata.capturedAt)}
                </span>
                {operator ? (
                  <Badge className={`status-pill status-pill--${item.metadata.uploadStatus}`}>
                    {STATUS_LABEL[item.metadata.uploadStatus]}
                  </Badge>
                ) : null}
              </div>
              {item.qrDataUrl ? (
                <div className="gallery-tile__qr-wrapper">
                  <RetryImage
                    isQr
                    alt={`QR code for the photo captured at ${formatTimestamp(item.metadata.capturedAt)}`}
                    className="gallery-tile__qr"
                    decoding="async"
                    draggable="false"
                    loading={item.qrDataUrl.startsWith('data:') ? 'eager' : 'lazy'}
                    src={item.qrDataUrl}
                  />
                </div>
              ) : null}
              {operator ? (
                <table className="gallery-tile__metadata">
                  <tbody>
                    <tr>
                      <th scope="row">Captured</th>
                      <td>{formatTimestamp(item.metadata.capturedAt)}</td>
                    </tr>
                    <tr>
                      <th scope="row">Photos</th>
                      <td>{item.metadata.photoCount}</td>
                    </tr>
                    <tr>
                      <th scope="row">Frame</th>
                      <td>{item.metadata.frameName ?? '—'}</td>
                    </tr>
                    <tr>
                      <th scope="row">Upload</th>
                      <td>{STATUS_LABEL[item.metadata.uploadStatus]}</td>
                    </tr>
                    <tr>
                      <th scope="row">Cloud expiry</th>
                      <td>
                        {item.metadata.cloudExpiresAt
                          ? formatTimestamp(item.metadata.cloudExpiresAt)
                          : '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              ) : null}
              {operator && item.metadata.uploadStatus === 'failed' && job ? (
                <div className="gallery-tile__action" onClick={(e) => e.stopPropagation()}>
                  <Button
                    icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                    onClick={() => onRetryJob?.(job.id)}
                    variant="secondary"
                    wide
                  >
                    Retry upload
                  </Button>
                </div>
              ) : null}
              {operator &&
              Boolean(onRepairCloudPhoto) &&
              item.metadata.uploadStatus === 'unavailable' ? (
                <div className="gallery-tile__action" onClick={(e) => e.stopPropagation()}>
                  <Button
                    icon={<CloudArrowUp aria-hidden="true" weight="bold" />}
                    loading={repairingSessionId === item.sessionId}
                    onClick={() => onRepairCloudPhoto?.(item.sessionId)}
                    variant="secondary"
                    wide
                  >
                    Repair cloud copy
                  </Button>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <Dialog onOpenChange={(open) => !open && setDetailSessionId(null)} open={Boolean(detailItem)}>
        {detailItem ? (
          <DialogPopup
            className="recent-detail-modal"
            maxWidthClass="max-w-4xl"
            showCloseButton={false}
            tone={tone}
          >
            <DialogHeader className="recent-detail-modal__header">
              <div className="recent-detail-modal__title-group">
                <DialogTitle>
                  <Images aria-hidden="true" weight="bold" /> Photo Details
                </DialogTitle>
                <DialogDescription className="recent-detail-modal__subtitle">
                  {formatTimestamp(detailItem.metadata.capturedAt)}
                </DialogDescription>
              </div>
              <DialogClose
                render={
                  <Button
                    aria-label="Close photo details"
                    className="recent-detail-modal__close"
                    size="icon"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <X aria-hidden="true" weight="bold" />
              </DialogClose>
            </DialogHeader>

            <DialogPanel
              aria-label="Scrollable photo details"
              className="recent-detail-modal__body"
              tabIndex={0}
            >
              <div className="recent-detail-modal__strip-col">
                <RetryImage
                  alt={`Enlarged photo captured at ${formatTimestamp(detailItem.metadata.capturedAt)}`}
                  className="recent-detail-modal__image"
                  decoding="async"
                  draggable="false"
                  src={detailItem.detailUrl}
                />
              </div>

              <div className="recent-detail-modal__info-col">
                {detailItem.qrDataUrl ? (
                  <div className="recent-detail-modal__qr-card">
                    <div className="recent-detail-modal__qr-label">
                      <QrCode aria-hidden="true" weight="bold" />
                      <span>Guest Download QR Code</span>
                    </div>
                    <RetryImage
                      isQr
                      alt="Guest download QR code"
                      className="recent-detail-modal__qr-img"
                      draggable="false"
                      src={detailItem.qrDataUrl}
                      hint={
                        <p className="recent-detail-modal__qr-hint">
                          Scan with your smartphone camera to download this photo.
                        </p>
                      }
                    />
                  </div>
                ) : null}

                {operator ? (
                  <div className="recent-detail-modal__meta-card">
                    <h3>Metadata</h3>
                    <table className="recent-detail-modal__table">
                      <tbody>
                        <tr>
                          <th scope="row">Captured</th>
                          <td>{formatTimestamp(detailItem.metadata.capturedAt)}</td>
                        </tr>
                        <tr>
                          <th scope="row">Photo Count</th>
                          <td>{detailItem.metadata.photoCount} photos</td>
                        </tr>
                        <tr>
                          <th scope="row">Frame</th>
                          <td>{detailItem.metadata.frameName ?? 'Default Frame'}</td>
                        </tr>
                        <tr>
                          <th scope="row">Upload Status</th>
                          <td>
                            <span
                              className={`status-pill status-pill--${detailItem.metadata.uploadStatus}`}
                            >
                              {STATUS_LABEL[detailItem.metadata.uploadStatus]}
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <th scope="row">Cloud Expiry</th>
                          <td>
                            {detailItem.metadata.cloudExpiresAt
                              ? formatTimestamp(detailItem.metadata.cloudExpiresAt)
                              : 'Not uploaded / Local only'}
                          </td>
                        </tr>
                        <tr>
                          <th scope="row">Session ID</th>
                          <td className="recent-detail-modal__session-id">
                            <code>{detailItem.sessionId}</code>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : null}

                {printing && detailItem.metadata.printable ? (
                  <div className="recent-detail-modal__retry-box">
                    <ReprintControl key={detailItem.sessionId} sessionId={detailItem.sessionId} />
                  </div>
                ) : null}

                {operator && detailItem.metadata.uploadStatus === 'failed' && detailJob ? (
                  <div className="recent-detail-modal__retry-box">
                    <Button
                      icon={<ArrowClockwise aria-hidden="true" weight="bold" />}
                      onClick={() => {
                        onRetryJob?.(detailJob.id);
                        setDetailSessionId(null);
                      }}
                      variant="secondary"
                      wide
                    >
                      Retry cloud upload
                    </Button>
                  </div>
                ) : null}
                {operator &&
                Boolean(onRepairCloudPhoto) &&
                detailItem.metadata.uploadStatus === 'unavailable' ? (
                  <div className="recent-detail-modal__retry-box">
                    <Button
                      icon={<CloudArrowUp aria-hidden="true" weight="bold" />}
                      loading={repairingSessionId === detailItem.sessionId}
                      onClick={() => onRepairCloudPhoto?.(detailItem.sessionId)}
                      variant="secondary"
                      wide
                    >
                      Repair cloud copy
                    </Button>
                  </div>
                ) : null}
              </div>
            </DialogPanel>

            <DialogFooter className="recent-detail-modal__footer">
              <DialogClose render={<Button type="button" variant="secondary" />}>Close</DialogClose>
            </DialogFooter>
          </DialogPopup>
        ) : null}
      </Dialog>
    </section>
  );

  if (operator) {
    return content;
  }

  return (
    <Dialog onOpenChange={(open) => !open && onClose()} open>
      <DialogPopup
        className="recent-gallery-shell"
        maxWidthClass="max-w-6xl"
        showCloseButton={false}
        tone={tone}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Recent photos</DialogTitle>
          <DialogDescription>Recently captured photos available on this booth.</DialogDescription>
        </DialogHeader>
        <DialogPanel className="p-0">{content}</DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function formatTimestamp(value: number): string {
  return new Date(value).toLocaleString();
}

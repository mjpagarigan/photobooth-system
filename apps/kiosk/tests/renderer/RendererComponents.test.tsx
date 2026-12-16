// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FRAME_ARTWORK_Z_INDEX,
  type AdminHealth,
  type AdminSettings,
  type FrameLayout,
  type FrameSummary,
  type GalleryItem,
} from '@grace-booth/shared';

import { useState, type ComponentProps } from 'react';
import {
  AdminSettings as SettingsPane,
  SettingsNavigation,
  type SettingsSection,
} from '../../src/renderer/admin/AdminSettings';
import { AdminShell } from '../../src/renderer/admin/AdminShell';
import { FrameEditor } from '../../src/renderer/admin/FrameEditor';
import { fitFrameWithin } from '../../src/renderer/admin/frame-editor-layout';
import { posePromptForShot } from '../../src/renderer/capture-helpers';
import { FrameImportDialog } from '../../src/renderer/components/FrameImportDialog';
import { PasscodeDialog } from '../../src/renderer/components/PasscodeDialog';
import { PhotoSlot } from '../../src/renderer/components/PhotoSlot';
import { Photostrip } from '../../src/renderer/components/Photostrip';
import { RecentGallery } from '../../src/renderer/components/RecentGallery';
import { AttractScreen } from '../../src/renderer/screens/AttractScreen';
import { CaptureScreen } from '../../src/renderer/screens/CaptureScreen';
import { FinalQrScreen } from '../../src/renderer/screens/FinalQrScreen';
import { ProcessingScreen } from '../../src/renderer/screens/ProcessingScreen';
import { RecoveryScreen } from '../../src/renderer/screens/RecoveryScreen';
import { ReviewScreen } from '../../src/renderer/screens/ReviewScreen';
import {
  ANNIVERSARY_FRAME_LAYOUT,
  DEFAULT_FRAME_LAYOUT,
  FIXTURE_ALT_STRIP_FRAME_URL,
  FIXTURE_STRIP_FRAME_URL,
  mockPhotoFor,
} from '../../src/renderer/local-fixtures';
import { recoveryVariantFor, safeGuestMessage } from '../../src/renderer/types';

const FRAME = {
  id: '22222222-2222-4222-8222-222222222222',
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
  mediaUrl: FIXTURE_ALT_STRIP_FRAME_URL,
  slots: ANNIVERSARY_FRAME_LAYOUT,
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
  frames: [FRAME, FRAME_2],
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
  revision: 4,
};

const HEALTH: AdminHealth = {
  camera: { state: 'healthy', code: null, message: 'Camera ready.', checkedAt: 1 },
  cloud: { state: 'degraded', code: 'offline', message: 'Retrying.', checkedAt: 1 },
  database: { state: 'healthy', code: null, message: 'Database ready.', checkedAt: 1 },
  encryption: { state: 'healthy', code: null, message: 'Encryption ready.', checkedAt: 1 },
};

afterEach(cleanup);

describe('guest screen components', () => {
  it('shows cloud repair only to operators for confirmed-unavailable photos', async () => {
    const item: GalleryItem = {
      sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      previewUrl: 'data:image/jpeg;base64,AA==',
      detailUrl: 'data:image/jpeg;base64,AA==',
      qrDataUrl: null,
      metadata: {
        capturedAt: 1,
        photoCount: 3,
        frameName: 'Test',
        uploadStatus: 'unavailable',
        cloudExpiresAt: Date.now() + 60_000,
        printable: false,
      },
    };
    const repair = vi.fn();
    const { rerender } = render(
      <RecentGallery items={[item]} onClose={() => undefined} operator={false} />,
    );
    expect(screen.queryByRole('button', { name: /repair cloud copy/i })).not.toBeInTheDocument();

    rerender(<RecentGallery items={[item]} onClose={() => undefined} operator />);
    expect(screen.queryByRole('button', { name: /repair cloud copy/i })).not.toBeInTheDocument();

    rerender(
      <RecentGallery
        items={[item]}
        onClose={() => undefined}
        onRepairCloudPhoto={repair}
        operator
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /repair cloud copy/i }));
    expect(repair).toHaveBeenCalledWith(item.sessionId);
    expect(screen.queryByRole('img', { name: /QR code/i })).not.toBeInTheDocument();
  });

  it('hides operator metadata from guests and forwards tone to both dialogs', async () => {
    const item: GalleryItem = {
      sessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      previewUrl: 'data:image/jpeg;base64,AA==',
      detailUrl: 'data:image/jpeg;base64,AA==',
      qrDataUrl: 'data:image/png;base64,AA==',
      metadata: {
        capturedAt: 1,
        photoCount: 3,
        frameName: 'Test',
        uploadStatus: 'uploaded',
        cloudExpiresAt: Date.now() + 60_000,
        printable: false,
      },
    };
    const user = userEvent.setup();
    render(<RecentGallery items={[item]} onClose={() => undefined} operator={false} tone="dark" />);

    expect(screen.getByRole('dialog')).toHaveAttribute('data-tone', 'dark');
    expect(screen.queryByText('Uploaded')).not.toBeInTheDocument();

    const tile = screen.getByRole('button', { name: /view photo captured at/i });
    await user.click(tile);

    const detailHeading = screen.getByRole('heading', { name: /photo details/i });
    expect(detailHeading.closest('[role="dialog"]')).toHaveAttribute('data-tone', 'dark');
    expect(screen.queryByText('Upload Status')).not.toBeInTheDocument();
    expect(screen.queryByText('Cloud Expiry')).not.toBeInTheDocument();
    expect(screen.queryByText(item.sessionId)).not.toBeInTheDocument();

    const detailClose = screen.getByRole('button', { name: /close photo details/i });
    expect(detailClose).toHaveFocus();

    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(tile).toHaveFocus();
  });

  it('renders more than 20 items, distinguishes previewUrl from detailUrl, and sets loading attributes by URL scheme', async () => {
    const items: GalleryItem[] = Array.from({ length: 25 }, (_, index) => {
      const mediaItem = index < 24;
      return {
        sessionId: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
        previewUrl: mediaItem
          ? `grace-booth-media://asset/preview-${index + 1}`
          : 'data:image/jpeg;base64,AA==',
        detailUrl: mediaItem
          ? `grace-booth-media://asset/detail-${index + 1}`
          : 'data:image/jpeg;base64,BB==',
        qrDataUrl: mediaItem
          ? `grace-booth-media://asset/qr-${index + 1}`
          : 'data:image/png;base64,CC==',
        metadata: {
          capturedAt: 1_700_000_000_000 - index * 60_000,
          photoCount: 3,
          frameName: 'Test',
          uploadStatus: 'uploaded',
          cloudExpiresAt: 1_800_000_000_000,
          printable: false,
        },
      };
    });

    const user = userEvent.setup();
    render(<RecentGallery items={items} onClose={() => undefined} operator />);

    expect(screen.getAllByTestId(/^gallery-item-/)).toHaveLength(25);
    expect(screen.getByTestId('gallery-item-25')).toBeInTheDocument();

    const firstPreview = screen
      .getByTestId('gallery-item-1')
      .querySelector<HTMLImageElement>('.gallery-tile__preview');
    const firstQr = screen
      .getByTestId('gallery-item-1')
      .querySelector<HTMLImageElement>('.gallery-tile__qr');
    expect(firstPreview).toHaveAttribute('src', 'grace-booth-media://asset/preview-1');
    expect(firstPreview).toHaveAttribute('loading', 'lazy');
    expect(firstPreview).toHaveAttribute('decoding', 'async');
    expect(firstQr).toHaveAttribute('loading', 'lazy');
    expect(firstQr).toHaveAttribute('decoding', 'async');

    const dataPreview = screen
      .getByTestId('gallery-item-25')
      .querySelector<HTMLImageElement>('.gallery-tile__preview');
    const dataQr = screen
      .getByTestId('gallery-item-25')
      .querySelector<HTMLImageElement>('.gallery-tile__qr');
    expect(dataPreview).toHaveAttribute('loading', 'eager');
    expect(dataPreview).toHaveAttribute('decoding', 'async');
    expect(dataQr).toHaveAttribute('loading', 'eager');
    expect(dataQr).toHaveAttribute('decoding', 'async');

    await user.click(screen.getByTestId('gallery-item-1').querySelector('.gallery-tile__open')!);
    const detailImage = document.querySelector<HTMLImageElement>('.recent-detail-modal__image');
    expect(detailImage).toHaveAttribute('src', 'grace-booth-media://asset/detail-1');
    expect(detailImage).toHaveAttribute('decoding', 'async');
  });

  it('keeps detail modal synchronized when items refresh and shows today empty state and conditional skeleton', async () => {
    const sessionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const unavailableItem: GalleryItem = {
      sessionId,
      previewUrl: 'grace-booth-media://asset/preview-unavail',
      detailUrl: 'grace-booth-media://asset/detail-unavail',
      qrDataUrl: null,
      metadata: {
        capturedAt: 1_700_000_000_000,
        photoCount: 3,
        frameName: 'Test',
        uploadStatus: 'unavailable',
        cloudExpiresAt: null,
        printable: false,
      },
    };
    const repairedItem: GalleryItem = {
      ...unavailableItem,
      detailUrl: 'grace-booth-media://asset/detail-repaired',
      qrDataUrl: 'data:image/png;base64,cmVwYWlyZWQ=',
      metadata: {
        ...unavailableItem.metadata,
        uploadStatus: 'uploaded',
        cloudExpiresAt: 1_800_000_000_000,
      },
    };

    const user = userEvent.setup();
    const repair = vi.fn();
    const { rerender } = render(
      <RecentGallery busy items={[]} onClose={() => undefined} operator />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/loading recent photos/i);
    expect(screen.queryByText('No photos today yet.')).not.toBeInTheDocument();

    rerender(<RecentGallery busy={false} items={[]} onClose={() => undefined} operator />);
    expect(screen.getByText('No photos today yet.')).toBeVisible();
    expect(
      screen.getByText('Finished photos captured today on this booth appear here.'),
    ).toBeVisible();

    rerender(
      <RecentGallery
        busy
        items={[unavailableItem]}
        onClose={() => undefined}
        onRepairCloudPhoto={repair}
        operator
      />,
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /view photo captured at/i }));
    const modal = screen.getByRole('dialog');
    expect(modal).toBeVisible();
    expect(modal.querySelector('button[aria-label="Close photo details"]')).toBeInTheDocument();
    expect(
      Array.from(modal.querySelectorAll('button')).some((button) =>
        /repair cloud copy/i.test(button.textContent),
      ),
    ).toBe(true);
    expect(screen.queryByAltText('Guest download QR code')).not.toBeInTheDocument();

    rerender(
      <RecentGallery
        busy={false}
        items={[repairedItem]}
        onClose={() => undefined}
        onRepairCloudPhoto={repair}
        operator
      />,
    );

    const updatedModal = screen.getByRole('dialog');
    expect(updatedModal).toBeVisible();
    expect(screen.getByAltText('Guest download QR code')).toHaveAttribute(
      'src',
      'data:image/png;base64,cmVwYWlyZWQ=',
    );
    expect(
      updatedModal.querySelector<HTMLImageElement>('.recent-detail-modal__image'),
    ).toHaveAttribute('src', 'grace-booth-media://asset/detail-repaired');
    expect(
      Array.from(updatedModal.querySelectorAll('button')).some((button) =>
        /repair cloud copy/i.test(button.textContent),
      ),
    ).toBe(false);

    rerender(<RecentGallery busy={false} items={[]} onClose={() => undefined} operator />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders the locked countdown progress and current pose', () => {
    render(<CaptureScreen phase="countdown" secondsRemaining={5} shotNumber={3} />);
    expect(screen.getByText('Photo 3 of 3')).toBeVisible();
    expect(screen.getByTestId('countdown-value')).toHaveTextContent('5');
    expect(screen.getByText(/Celebrate Together · Grand celebratory finale!/i)).toBeVisible();
  });

  it('produces at least four distinct pose prompts and always lands the finale on the final shot', () => {
    const fourShotPrompts = [1, 2, 3, 4].map((shot) => posePromptForShot(shot, 4));
    expect(new Set(fourShotPrompts).size).toBe(4);
    expect(fourShotPrompts[3]).toContain('Celebrate Together');
    expect(posePromptForShot(1, 1)).toContain('Celebrate Together');
    expect(posePromptForShot(5, 5)).toContain('Celebrate Together');
    expect(posePromptForShot(3, 5)).not.toContain('Celebrate Together');
  });

  it('renders per-shot guest review controls, labels, disabled states, and keeps the video node mounted across phases', async () => {
    const user = userEvent.setup();
    const onAcceptShot = vi.fn();
    const onRetakeShot = vi.fn();
    const liveVideoRef = vi.fn();

    const { rerender } = render(
      <CaptureScreen
        phase="countdown"
        secondsRemaining={8}
        shotNumber={2}
        totalShots={4}
        liveVideoRef={liveVideoRef}
        liveStreamReady
      />,
    );
    const videoDuringCountdown = screen.getByTestId('viewfinder-live');

    rerender(
      <CaptureScreen
        phase="capturing"
        shotNumber={2}
        totalShots={4}
        liveVideoRef={liveVideoRef}
        liveStreamReady
      />,
    );
    expect(screen.getByTestId('viewfinder-live')).toBe(videoDuringCountdown);

    rerender(
      <CaptureScreen
        phase="shot_review"
        shotNumber={2}
        totalShots={4}
        capturedPhotoUrl="/mock/photo-2.jpg"
        captureUrls={['/mock/photo-1.jpg', '/mock/photo-2.jpg']}
        canAcceptShot
        canRetakeShot
        liveVideoRef={liveVideoRef}
        liveStreamReady
        onAcceptShot={onAcceptShot}
        onRetakeShot={onRetakeShot}
      />,
    );
    expect(screen.getByTestId('shot-review-screen')).toBeVisible();
    expect(screen.getByTestId('viewfinder-live')).toBe(videoDuringCountdown);
    expect(screen.getByTestId('shot-review-image')).toHaveAttribute('src', '/mock/photo-2.jpg');
    expect(screen.getByRole('heading', { name: /like this shot\?/i })).toHaveAttribute(
      'tabindex',
      '-1',
    );
    expect(screen.getByTestId('shot-review-strip').querySelectorAll('li')).toHaveLength(4);
    expect(
      screen.getByTestId('shot-review-strip').querySelector('[data-slot="2"]'),
    ).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('shot-review-continue')).toHaveTextContent('Next photo');
    expect(screen.getByTestId('shot-review-retake')).toHaveTextContent('Retake photo');

    await user.click(screen.getByTestId('shot-review-retake'));
    await user.click(screen.getByTestId('shot-review-continue'));
    expect(onRetakeShot).toHaveBeenCalledOnce();
    expect(onAcceptShot).toHaveBeenCalledOnce();

    rerender(
      <CaptureScreen
        phase="shot_review"
        shotNumber={4}
        totalShots={4}
        capturedPhotoUrl="/mock/photo-4.jpg"
        captureUrls={[
          '/mock/photo-1.jpg',
          '/mock/photo-2.jpg',
          '/mock/photo-3.jpg',
          '/mock/photo-4.jpg',
        ]}
        busy
        canAcceptShot
        canRetakeShot
        liveVideoRef={liveVideoRef}
        liveStreamReady
        onAcceptShot={onAcceptShot}
        onRetakeShot={onRetakeShot}
      />,
    );
    expect(screen.getByTestId('shot-review-continue')).toHaveTextContent('Review all photos');
    expect(screen.getByTestId('shot-review-continue')).toBeDisabled();
    expect(screen.getByTestId('shot-review-retake')).toBeDisabled();

    rerender(
      <CaptureScreen
        phase="shot_review"
        shotNumber={4}
        totalShots={4}
        capturedPhotoUrl={null}
        captureUrls={['/mock/photo-1.jpg', '/mock/photo-2.jpg', '/mock/photo-3.jpg']}
        canAcceptShot={false}
        canRetakeShot
        liveVideoRef={liveVideoRef}
        liveStreamReady
        onAcceptShot={onAcceptShot}
        onRetakeShot={onRetakeShot}
      />,
    );
    expect(screen.getByTestId('shot-review-continue')).toBeDisabled();
    expect(screen.getByTestId('shot-review-retake')).toBeEnabled();

    rerender(
      <CaptureScreen
        phase="countdown"
        secondsRemaining={8}
        shotNumber={3}
        totalShots={4}
        liveVideoRef={liveVideoRef}
        liveStreamReady
      />,
    );
    expect(screen.getByTestId('viewfinder-live')).toBe(videoDuringCountdown);
  });

  it('uses a bounded grid on ReviewScreen when four or more photos are present', () => {
    const fourSlotFrame = {
      ...FRAME,
      slots: [
        ...FRAME.slots,
        {
          slotIndex: 4,
          zIndex: 3,
          name: 'Photo 4',
          x: 0.5,
          y: 0.5,
          width: 0.4,
          height: 0.4,
          rotation: 0,
          layerPlacement: 'behind-frame' as const,
          cropMode: 'crop-to-fill' as const,
        },
      ],
    };

    const { rerender } = render(
      <ReviewScreen
        canAccept
        canRetake
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg']}
        frames={[FRAME]}
        onAccept={() => undefined}
        onRetake={() => undefined}
      />,
    );
    expect(screen.getByRole('list', { name: 'Your photos' })).not.toHaveClass('review-shots--grid');

    rerender(
      <ReviewScreen
        canAccept
        canRetake
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg', '/d.jpg']}
        frames={[fourSlotFrame]}
        onAccept={() => undefined}
        onRetake={() => undefined}
      />,
    );
    const list = screen.getByRole('list', { name: 'Your photos' });
    expect(list).toHaveClass('review-shots--grid');
    expect(list.querySelectorAll('img')).toHaveLength(4);
    expect(screen.getByText('All 4 photos captured')).toBeVisible();
  });

  it('adapts AttractScreen copy, ProcessingScreen strip slots, and mock photo lookup for 4+ slots', () => {
    expect(mockPhotoFor(4)).toBe('/mock/photo-4.jpg');
    expect(mockPhotoFor(5)).toBe('/mock/photo-1.jpg');

    const { container: attractContainer } = render(
      <AttractScreen
        canStart
        onOpenAdmin={() => undefined}
        onStart={() => undefined}
        shotCount={4}
      />,
    );
    expect(screen.getByText('Four photos. One keepsake.')).toBeVisible();
    expect(attractContainer.querySelectorAll('.attract-strip--center span')).toHaveLength(4);

    const { container: processingContainer } = render(
      <ProcessingScreen state="processing" totalShots={4} />,
    );
    expect(processingContainer.querySelectorAll('.processing-strip__shot')).toHaveLength(4);
  });

  it('renders only whole-set review actions across two collage options', async () => {
    const user = userEvent.setup();
    const captureUrls = ['/capture/one.jpg', '/capture/two.jpg', '/capture/three.jpg'];
    const onAccept = vi.fn();
    render(
      <ReviewScreen
        canAccept
        canRetake
        captureUrls={captureUrls}
        frames={[FRAME, FRAME_2]}
        onAccept={onAccept}
        onRetake={() => undefined}
      />,
    );
    expect(screen.getAllByRole('figure')).toHaveLength(9);
    expect(screen.getByTestId('collage-option-1')).toHaveClass('is-selected');
    expect(screen.getByTestId('collage-option-2')).not.toHaveClass('is-selected');

    await user.click(screen.getByTestId('collage-option-2'));
    expect(screen.getByTestId('collage-option-2')).toHaveClass('is-selected');
    expect(screen.getByTestId('collage-option-1')).not.toHaveClass('is-selected');

    await user.click(screen.getByRole('button', { name: /use these photos/i }));
    expect(onAccept).toHaveBeenCalledWith(FRAME_2.id, null);
    expect(screen.getByRole('button', { name: /all layouts/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /retake all photos/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /use these photos/i })).toBeVisible();
    expect(screen.queryByText(/retake photo 1/i)).not.toBeInTheDocument();
  });

  it('preserves a landscape frame aspect in the review card and layouts picker', async () => {
    const user = userEvent.setup();
    const landscapeFrame = {
      ...FRAME,
      width: 1920,
      height: 1080,
      slots: [{ ...FRAME.slots[0]!, slotIndex: 1, x: 0.05, y: 0.05, width: 0.9, height: 0.9 }],
    };

    render(
      <ReviewScreen
        canAccept
        canRetake={false}
        captureUrls={['/a.jpg']}
        frames={[landscapeFrame, { ...landscapeFrame, id: FRAME_2.id, name: FRAME_2.name }]}
        onAccept={() => undefined}
        onRetake={() => undefined}
      />,
    );

    const cardPreview = screen.getByRole('group', { name: /preview in collage option 1/i });
    expect(screen.getByTestId('collage-option-1')).toHaveClass('is-landscape');
    expect(cardPreview).toHaveStyle({ aspectRatio: '1920 / 1080' });
    expect(cardPreview.style.getPropertyValue('--frame-preview-aspect')).toBe('1.7777777777777777');

    await user.click(screen.getByRole('button', { name: /all layouts/i }));
    const pickerPreview = screen.getByRole('group', {
      name: /preview in m\.a\.t\. 42nd anniversary/i,
    });
    expect(pickerPreview.style.getPropertyValue('--frame-preview-aspect')).toBe(
      '1.7777777777777777',
    );
  });

  it('defaults ReviewScreen selection to activeFrameId and singularizes single-frame copy', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn();
    const customOneShot = {
      ...FRAME,
      id: 'aaaaaaaa-1111-4111-8111-111111111111',
      name: 'Bordered 4R',
      width: 3600,
      height: 2400,
      slots: [
        { ...FRAME.slots[0]!, slotIndex: 1, zIndex: 0, x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
      ],
    };
    const noFrame = {
      ...FRAME,
      id: 'bbbbbbbb-2222-4222-8222-222222222222',
      name: 'No Frame (4R)',
      width: 3600,
      height: 2400,
      slots: [{ ...FRAME.slots[0]!, slotIndex: 1, zIndex: 0, x: 0, y: 0, width: 1, height: 1 }],
    };

    const { rerender } = render(
      <ReviewScreen
        activeFrameId={noFrame.id}
        canAccept
        canRetake={false}
        captureUrls={['/a.jpg']}
        frames={[customOneShot, noFrame]}
        onAccept={onAccept}
        onRetake={() => undefined}
      />,
    );

    expect(screen.getByTestId('collage-option-2')).toHaveClass('is-selected');
    expect(screen.getByTestId('collage-option-1')).not.toHaveClass('is-selected');

    await user.click(screen.getByRole('button', { name: /use these photos/i }));
    expect(onAccept).toHaveBeenCalledWith(noFrame.id, null);

    rerender(
      <ReviewScreen
        activeFrameId={noFrame.id}
        canAccept
        canRetake={false}
        captureUrls={['/a.jpg']}
        frames={[noFrame]}
        onAccept={onAccept}
        onRetake={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: /all layouts/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/pick a layout/i)).not.toBeInTheDocument();
    expect(screen.getByText('Photo captured')).toBeVisible();
  });

  it('renders one preview per stored frame and supports keyboard-only walkthrough', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn();
    const third = {
      ...FRAME,
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Summer Fair Strip',
    };
    const fiveFrames = [FRAME, FRAME_2, third];
    render(
      <ReviewScreen
        canAccept
        canRetake={false}
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg']}
        frames={fiveFrames}
        onAccept={onAccept}
        onRetake={() => undefined}
      />,
    );
    expect(screen.getByTestId('collage-option-1')).toBeVisible();
    expect(screen.getByTestId('collage-option-2')).toBeVisible();
    expect(screen.getByTestId('collage-option-3')).toBeVisible();
    expect(screen.getByTestId('collage-option-1')).toHaveClass('is-selected');
    expect(screen.queryByTestId('collage-option-4')).not.toBeInTheDocument();

    screen.getByTestId('collage-option-1').focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('collage-option-2')).toHaveClass('is-selected');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('collage-option-3')).toHaveClass('is-selected');
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('collage-option-3')).toHaveClass('is-selected');
    await user.click(screen.getByRole('button', { name: /use these photos/i }));
    expect(onAccept).toHaveBeenCalledWith(third.id, null);
  });

  it('distinguishes collage processing from upload backoff without claiming readiness', () => {
    const { rerender } = render(<ProcessingScreen state="processing" />);
    expect(screen.getByRole('heading', { name: /Creating your keepsake\./ })).toBeVisible();
    expect(screen.getByText('It only takes a few seconds.')).toBeVisible();
    expect(screen.getByTestId('processing-animation')).toBeVisible();
    expect(screen.queryByText('Photo ready')).not.toBeInTheDocument();

    rerender(<ProcessingScreen state="pending_upload" />);
    expect(screen.getByRole('heading', { name: /Your photo is safely saved\./ })).toBeVisible();
    expect(screen.getByTestId('processing-screen')).toHaveAttribute('data-state', 'pending_upload');
  });

  it('exposes no recovery action while interrupted reconciliation runs', () => {
    render(
      <RecoveryScreen
        onOpenAdmin={() => undefined}
        onRestart={() => undefined}
        onRetryUpload={() => undefined}
        variant="interrupted"
      />,
    );
    expect(screen.getByTestId('recovery-interrupted')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('refers guests to a booth operator on camera and upload recovery screens', () => {
    const { rerender } = render(
      <RecoveryScreen
        onOpenAdmin={() => undefined}
        onRestart={() => undefined}
        onRetryUpload={() => undefined}
        variant="camera"
      />,
    );
    expect(screen.getByText(/ask a booth operator to check the camera/i)).toBeVisible();
    expect(screen.getByText(/still stuck\? ask a booth operator\./i)).toBeVisible();
    expect(screen.queryByText(/volunteer/i)).not.toBeInTheDocument();

    rerender(
      <RecoveryScreen
        canFinishOffline
        canRetryUpload
        onFinishOffline={() => undefined}
        onOpenAdmin={() => undefined}
        onRestart={() => undefined}
        onRetryUpload={() => undefined}
        variant="upload"
      />,
    );
    expect(screen.getByText(/still stuck\? ask a booth operator\./i)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Finish offline' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Retry upload' })).toBeVisible();
    expect(screen.queryByText(/volunteer/i)).not.toBeInTheDocument();
  });

  it('switches FinalQrScreen copy between cloud retention and local Wi-Fi delivery', () => {
    const { rerender } = render(
      <FinalQrScreen collageUrl="/collage.jpg" onDone={() => undefined} qrImageUrl="/qr.png" />,
    );
    const qr = screen.getByAltText(/QR code for your private photo download/i);
    expect(screen.queryByText('Ready to download')).not.toBeInTheDocument();
    fireEvent.error(qr);
    expect(screen.getByRole('alert')).toHaveTextContent('QR code unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry code' }));
    fireEvent.load(screen.getByAltText(/QR code for your private photo download/i));
    expect(screen.getByText('Ready to download')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Available for 30 days' })).toBeVisible();
    expect(screen.getByText('Anyone with this code can download')).toBeVisible();

    rerender(
      <FinalQrScreen
        cloudRetentionDays={14}
        collageUrl="/collage.jpg"
        deliveryMode="cloud"
        onDone={() => undefined}
        qrImageUrl="/qr.png"
      />,
    );
    expect(screen.getByRole('heading', { name: 'Available for 14 days' })).toBeVisible();

    rerender(
      <FinalQrScreen
        collageUrl="/collage.jpg"
        deliveryMode="offline"
        onDone={() => undefined}
        qrImageUrl="/qr.png"
      />,
    );
    expect(screen.getByText('Local Wi-Fi')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Save on this network' })).toBeVisible();
    expect(screen.getByText('Connect your phone to the booth Wi-Fi, then scan')).toBeVisible();
    expect(screen.queryByText(/available for/i)).not.toBeInTheDocument();
  });

  it('opens the ReviewScreen frame layouts picker in dark tone with frame copy', async () => {
    const user = userEvent.setup();
    render(
      <ReviewScreen
        canAccept
        canRetake
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg']}
        frames={[FRAME, FRAME_2]}
        onAccept={() => undefined}
        onRetake={() => undefined}
      />,
    );

    await user.click(screen.getByRole('button', { name: /all layouts/i }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('data-tone', 'dark');
    expect(screen.getByText('Choose from all 2 frames for your keepsake.')).toBeVisible();
    expect(screen.queryByText(/templates|photostrip/i)).not.toBeInTheDocument();
  });

  it('renders a neutral empty placeholder in PhotoSlot when src is missing', () => {
    const { container, rerender } = render(<PhotoSlot index={1} />);
    expect(container.querySelector('.photo-slot__empty')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();

    rerender(<PhotoSlot index={1} src="/capture/one.jpg" />);
    expect(container.querySelector('.photo-slot__empty')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Photo 1' })).toHaveAttribute('src', '/capture/one.jpg');
  });

  it('shows capturing feedback during the capturing phase and focuses Start photo session on AttractScreen', () => {
    render(<CaptureScreen phase="capturing" shotNumber={2} totalShots={3} />);
    expect(screen.getByText('Taking photo…')).toBeVisible();

    cleanup();
    render(<AttractScreen canStart onOpenAdmin={() => undefined} onStart={() => undefined} />);
    const heading = screen.getByRole('heading', { name: 'Hello, smile.' });
    expect(heading).not.toHaveAttribute('data-screen-heading');
    expect(screen.getByRole('button', { name: 'Start photo session' })).toHaveFocus();
  });

  it('wires SessionPrintStatus into ProcessingScreen, FinalQrScreen, and RecoveryScreen without duplicating live regions', () => {
    const { rerender } = render(
      <ProcessingScreen
        state="processing"
        printStatus={{ phase: 'preparing', origin: 'session', pendingCopies: 1, totalCopies: 1 }}
      />,
    );
    const processingPill = screen.getByTestId('session-print-status');
    expect(processingPill).toHaveAttribute('data-tone', 'dark');
    expect(processingPill).not.toHaveAttribute('role');
    expect(processingPill).toHaveTextContent('Preparing to print');

    rerender(<ProcessingScreen state="processing" printStatus={null} />);
    expect(screen.queryByTestId('session-print-status')).not.toBeInTheDocument();

    rerender(
      <FinalQrScreen
        collageUrl="/mock/photo-1.jpg"
        onDone={() => undefined}
        qrImageUrl="data:image/png;base64,AA=="
        printStatus={{ phase: 'completed', origin: 'session', totalCopies: 1, completedAt: 1_000 }}
      />,
    );
    const finalPill = screen.getByTestId('session-print-status');
    expect(finalPill).toHaveAttribute('data-tone', 'light');
    expect(finalPill).toHaveAttribute('role', 'status');
    expect(finalPill).toHaveTextContent('Print finished');

    rerender(
      <RecoveryScreen
        onOpenAdmin={() => undefined}
        onRestart={() => undefined}
        onRetryUpload={() => undefined}
        variant="upload"
        printStatus={{
          phase: 'paused',
          origin: 'session',
          reason: 'offline',
          detail: 'Printer offline.',
          printedCopies: 0,
          remainingCopies: 1,
          totalCopies: 1,
        }}
      />,
    );
    const recoveryPill = screen.getByTestId('session-print-status');
    expect(recoveryPill).toHaveAttribute('data-tone', 'light');
    expect(recoveryPill).not.toHaveAttribute('role');
    expect(recoveryPill).toHaveTextContent('Printing paused');
  });
});

describe('FrameEditor', () => {
  const baseProps = {
    onAddFrame: vi.fn(),
    onDeleteFrame: vi.fn(),
    onMoveFrame: vi.fn(),
    status: null,
  };

  it('offers recovery when the frame artwork fails to load', () => {
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={vi.fn()} />);
    fireEvent.error(screen.getByAltText('Current transparent frame overlay'));
    expect(screen.getByRole('button', { name: 'Save configuration' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry preview' }));
    expect(screen.getByAltText('Current transparent frame overlay')).toBeInTheDocument();
  });

  it('contains a 16:9 frame inside the available viewer without cropping or stretching', () => {
    expect(fitFrameWithin(1000, 700, 1920, 1080)).toEqual({ width: 1000, height: 562.5 });
    expect(fitFrameWithin(1000, 700, 1080, 1920)).toEqual({ width: 393.75, height: 700 });
  });

  it('places layer controls above position and moves a one-slot frame across frame artwork', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    const oneSlotFrame = { ...FRAME, width: 1920, height: 1080, slots: [FRAME.slots[0]!] };
    render(<FrameEditor {...baseProps} frames={[oneSlotFrame]} onSave={onSave} />);

    const bringForward = screen.getByRole('button', { name: 'Bring forward' });
    const positionLegend = screen.getByText('Position & scale (%)');
    expect(
      bringForward.compareDocumentPosition(positionLegend) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(bringForward);
    expect(screen.getByRole('status')).toHaveTextContent('Photo 1 moved above frame artwork.');
    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    expect(onSave.mock.calls[0]?.[2][0]?.layerPlacement).toBe('above-frame');

    await user.click(bringForward);
    expect(screen.getByRole('status')).toHaveTextContent('Photo 1 is already at the front.');

    await user.click(screen.getByRole('button', { name: 'Send to back' }));
    expect(screen.getByRole('status')).toHaveTextContent('Photo 1 moved behind frame artwork.');
    await user.click(screen.getByRole('button', { name: 'Send to back' }));
    expect(screen.getByRole('status')).toHaveTextContent('Photo 1 is already at the back.');
  });

  it('moves a multi-slot frame across frame artwork and persists above-frame placement', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={onSave} />);

    await user.click(screen.getByRole('button', { name: 'Bring to front' }));
    expect(screen.getByRole('status')).toHaveTextContent('Photo 1 moved above frame artwork.');

    await user.click(screen.getByRole('tab', { name: 'Slot 3' }));
    await user.click(screen.getByRole('button', { name: 'Bring forward' }));
    expect(screen.getByRole('status')).toHaveTextContent('Photo 3 moved above frame artwork.');

    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    const saved = onSave.mock.calls[0]?.[2];
    expect(saved?.find((slot) => slot.slotIndex === 1)?.layerPlacement).toBe('above-frame');
    expect(saved?.find((slot) => slot.slotIndex === 3)?.layerPlacement).toBe('above-frame');
    expect(saved?.find((slot) => slot.slotIndex === 2)?.layerPlacement).toBe('behind-frame');
  });

  it('updates and persists slot rotation via numeric input and quick preset buttons', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={onSave} />);

    const rotationInput = screen.getByLabelText('rotation degrees');
    fireEvent.change(rotationInput, { target: { value: '15' } });
    expect(rotationInput).toHaveValue(15);

    await user.click(screen.getByRole('button', { name: '+90°' }));
    expect(rotationInput).toHaveValue(90);

    await user.click(screen.getByRole('button', { name: '-90°' }));
    expect(rotationInput).toHaveValue(-90);

    await user.click(screen.getByRole('button', { name: '0°' }));
    expect(rotationInput).toHaveValue(0);

    fireEvent.change(rotationInput, { target: { value: '-12' } });
    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    expect(onSave.mock.calls[0]?.[2][0]?.rotation).toBe(-12);
  });

  it('shows Frame artwork in the Layers panel and selects a slot when its layer row is clicked', async () => {
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={() => undefined} />);

    const layersPanel = screen.getByTestId('frame-layers');
    expect(layersPanel).toHaveTextContent('Frame artwork');
    expect(layersPanel).toHaveTextContent('PNG');

    await user.click(screen.getByRole('button', { name: 'Photo 2' }));
    expect(screen.getByRole('heading', { name: 'Photo 2' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Slot 2' })).toHaveAttribute('aria-selected', 'true');
  });

  it('rotates a focused slot with bracket shortcuts and resets via the floating quick bar', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={onSave} />);

    expect(screen.getByTestId('slot-rotate-handle')).toBeVisible();
    const slotSurface = screen.getByRole('button', { name: 'Photo 1 preview' });
    fireEvent.keyDown(slotSurface, { key: '}', shiftKey: true });
    expect(screen.getByLabelText('rotation degrees')).toHaveValue(15);

    await user.click(screen.getByRole('button', { name: 'Reset rotation' }));
    expect(screen.getByLabelText('rotation degrees')).toHaveValue(0);

    await user.click(screen.getByRole('button', { name: 'Quick bring forward' }));
    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    expect(onSave.mock.calls[0]?.[2].map((slot) => slot.zIndex)).toEqual([1, 0, 2]);
  });

  it('renders Photostrip preview slots with rotation and layer z-index around frame artwork', () => {
    const layeredFrame = {
      ...FRAME,
      slots: [
        { ...FRAME.slots[0]!, rotation: -12, layerPlacement: 'behind-frame' as const, zIndex: 0 },
        { ...FRAME.slots[1]!, rotation: 18, layerPlacement: 'above-frame' as const, zIndex: 1 },
      ],
    };

    const { container } = render(
      <Photostrip
        captureUrls={['/a.jpg', '/b.jpg']}
        frame={layeredFrame}
        label="Layered strip preview"
        variant="preview"
      />,
    );

    const figures = container.querySelectorAll<HTMLElement>('.photostrip__slot');
    const artwork = container.querySelector<HTMLImageElement>('.photostrip__artwork');
    expect(figures).toHaveLength(2);
    expect(Number(artwork?.style.zIndex)).toBe(FRAME_ARTWORK_Z_INDEX);

    const behindSlot = figures[0]!;
    const aboveSlot = figures[1]!;
    expect(behindSlot.style.transform).toBe('rotate(-12deg)');
    expect(Number(behindSlot.style.zIndex)).toBeLessThan(FRAME_ARTWORK_Z_INDEX);
    expect(aboveSlot.style.transform).toBe('rotate(18deg)');
    expect(Number(aboveSlot.style.zIndex)).toBeGreaterThan(FRAME_ARTWORK_Z_INDEX);
  });

  it('persists changed layer order for overlapping slots', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={onSave} />);
    await user.click(screen.getByRole('button', { name: 'Bring forward' }));
    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    expect(onSave.mock.calls[0]?.[2].map((slot) => slot.zIndex)).toEqual([1, 0, 2]);
  });

  it('saves edited slot geometry as normalized coordinates for the selected frame', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={onSave} />);

    fireEvent.change(screen.getByLabelText('x percent'), { target: { value: '12.5' } });
    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0]?.[0]).toBe(FRAME.id);
    const savedSlots = onSave.mock.calls[0]?.[2];
    expect(savedSlots).toBeDefined();
    expect(savedSlots?.[0]?.x).toBeCloseTo(0.125);
  });

  it('renames the selected frame and resets its slot geometry', async () => {
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME, FRAME_2]} onSave={onSave} />);

    await user.click(screen.getByTestId('frame-item-2'));
    fireEvent.change(screen.getByLabelText('width percent'), { target: { value: '30' } });
    await user.click(screen.getByRole('button', { name: /reset slot/i }));
    expect(screen.getByLabelText('width percent')).toHaveValue(86);

    const nameInput = screen.getByLabelText('Frame name');
    fireEvent.change(nameInput, { target: { value: 'Renamed strip' } });
    await user.click(screen.getByRole('button', { name: /save configuration/i }));
    expect(onSave.mock.calls[0]?.[0]).toBe(FRAME_2.id);
    expect(onSave.mock.calls[0]?.[1]).toBe('Renamed strip');
  });

  it('adds, reorders, and requires confirmation before deleting frames', async () => {
    const onAddFrame = vi.fn();
    const onDeleteFrame = vi.fn();
    const onMoveFrame = vi.fn();
    const user = userEvent.setup();
    render(
      <FrameEditor
        busy={false}
        error={null}
        frames={[FRAME, FRAME_2]}
        onAddFrame={onAddFrame}
        onDeleteFrame={onDeleteFrame}
        onMoveFrame={onMoveFrame}
        onSave={() => undefined}
        status={null}
      />,
    );

    await user.click(screen.getByTestId('frame-add'));
    expect(onAddFrame).toHaveBeenCalledOnce();

    await user.click(screen.getByTestId('frame-item-1'));
    await user.click(screen.getByRole('button', { name: `Move ${FRAME.name} down` }));
    expect(onMoveFrame).toHaveBeenCalledWith(FRAME.id, 'down');

    const deleteButton = screen.getByRole('button', { name: `Delete ${FRAME.name}` });
    await user.click(deleteButton);
    expect(onDeleteFrame).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(deleteButton).toHaveFocus();
    await user.click(deleteButton);
    await user.click(screen.getByRole('button', { name: 'Delete frame' }));
    expect(onDeleteFrame).toHaveBeenCalledWith(FRAME.id);
  });

  it('displays singular 1 slot metadata cleanly in the FrameEditor library list', () => {
    const oneSlotFrame = {
      ...FRAME,
      name: 'No Frame (4R)',
      width: 3600,
      height: 2400,
      slots: [{ ...FRAME.slots[0]!, slotIndex: 1, zIndex: 0, x: 0, y: 0, width: 1, height: 1 }],
    };
    render(<FrameEditor {...baseProps} frames={[oneSlotFrame]} onSave={() => undefined} />);
    expect(screen.getByTestId('frame-item-1')).toHaveTextContent('1 slot · rev 1');
  });

  it('deletes the clicked row even when a different frame is currently selected', async () => {
    const onDeleteFrame = vi.fn();
    const user = userEvent.setup();
    render(
      <FrameEditor
        {...baseProps}
        frames={[FRAME, FRAME_2]}
        onDeleteFrame={onDeleteFrame}
        onSave={() => undefined}
      />,
    );

    // Row 1 (FRAME) is selected by default. Click trash on Row 2 (FRAME_2).
    await user.click(screen.getByRole('button', { name: `Delete ${FRAME_2.name}` }));
    expect(onDeleteFrame).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete frame' }));
    expect(onDeleteFrame).toHaveBeenCalledWith(FRAME_2.id);
  });

  it('confirms slot reduction through an AlertDialog instead of window.confirm', async () => {
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmMock);
    const onSave =
      vi.fn<(frameId: string, name: string, slots: FrameLayout, revision: number) => void>();
    const user = userEvent.setup();
    try {
      render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={onSave} />);
      const shotsInput = screen.getByLabelText('Shots / slots');
      fireEvent.change(shotsInput, { target: { value: '2' } });

      expect(confirmMock).not.toHaveBeenCalled();
      expect(screen.getByRole('alertdialog')).toBeVisible();
      expect(screen.getByText('Remove extra photo slots?')).toBeVisible();

      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByLabelText('Shots / slots')).toHaveValue(3);

      fireEvent.change(shotsInput, { target: { value: '2' } });
      await user.click(screen.getByRole('button', { name: 'Remove slots' }));
      expect(screen.getByLabelText('Shots / slots')).toHaveValue(2);

      await user.click(screen.getByRole('button', { name: /save configuration/i }));
      expect(onSave.mock.calls[0]?.[2]).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses roving keyboard selection for photo-slot tabs', async () => {
    const user = userEvent.setup();
    render(<FrameEditor {...baseProps} frames={[FRAME]} onSave={() => undefined} />);
    const first = screen.getByRole('tab', { name: 'Slot 1' });
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Slot 2' })).toHaveAttribute('aria-selected', 'true');
  });

  it('handles ReviewScreen with 1, 3, and 20 frames with roving tabindex and keyboard navigation', async () => {
    const user = userEvent.setup();
    const onAccept = vi.fn();

    // 1 Frame
    const { unmount: unmount1 } = render(
      <ReviewScreen
        canAccept
        canRetake={false}
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg']}
        frames={[FRAME]}
        onAccept={onAccept}
        onRetake={() => undefined}
      />,
    );
    expect(screen.getByTestId('collage-option-1')).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('collage-option-1')).toHaveClass('is-selected');
    unmount1();

    // 20 Frames
    const twentyFrames = Array.from({ length: 20 }, (_, index) => ({
      ...FRAME,
      id: `frame-${index + 1}-0000-0000-0000-000000000000`,
      name: `Frame Variant ${index + 1}`,
    }));
    render(
      <ReviewScreen
        canAccept
        canRetake={false}
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg']}
        frames={twentyFrames}
        onAccept={onAccept}
        onRetake={() => undefined}
      />,
    );

    expect(screen.getByTestId('collage-option-1')).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('collage-option-2')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByTestId('collage-option-20')).toBeInTheDocument();

    screen.getByTestId('collage-option-1').focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('collage-option-2')).toHaveClass('is-selected');
    expect(screen.getByTestId('collage-option-2')).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('collage-option-1')).toHaveAttribute('tabindex', '-1');
  });
});

describe('AdminShell', () => {
  it('exposes current-page navigation and keeps exit separate', async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    render(
      <AdminShell onExit={vi.fn()} onViewChange={onViewChange} view="frame">
        <p>Workspace</p>
      </AdminShell>,
    );
    expect(screen.getByRole('button', { name: 'Frame editor' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await user.click(screen.getByRole('button', { name: 'Recent photos' }));
    expect(onViewChange).toHaveBeenCalledWith('gallery');
    expect(screen.getByRole('button', { name: 'Back to booth' })).toBeVisible();
  });
});

function AdminSettingsScreen(
  props: Omit<ComponentProps<typeof SettingsPane>, 'section' | 'navigate'>,
) {
  const [section, navigate] = useState<SettingsSection>('overview');
  return (
    <>
      <SettingsNavigation
        section={section}
        navigate={navigate}
        failures={props.jobs.filter((job) => job.state === 'failed').length}
      />
      <SettingsPane {...props} section={section} navigate={navigate} />
    </>
  );
}

describe('AdminSettings', () => {
  const props = {
    health: HEALTH,
    jobs: [],
    onChangePasscode: vi.fn(),
    onChooseLanCertificate: vi.fn(),
    onConnectCloud: vi.fn(),
    onRefresh: vi.fn(),
    onRetryJob: vi.fn(),
    onSaveSettings: vi.fn(),
    settings: SETTINGS,
  };

  it('shows pending and missing checks without a false success, and surfaces failed diagnostics', () => {
    const { rerender } = render(<AdminSettingsScreen {...props} health={null} busy />);
    expect(screen.getByText('Checking system status…')).toBeVisible();
    rerender(<AdminSettingsScreen {...props} health={null} />);
    expect(screen.getByText('Status unavailable')).toBeVisible();
    const healthy = { ...HEALTH, cloud: { ...HEALTH.cloud, state: 'healthy' as const } };
    rerender(
      <AdminSettingsScreen
        {...props}
        health={{
          ...healthy,
          database: { ...HEALTH.database, state: 'unavailable', message: 'Database check failed.' },
        }}
      />,
    );
    expect(screen.getByText('Database check failed.')).toBeVisible();
    expect(screen.getByText('1 system needs attention')).toBeVisible();
    rerender(<AdminSettingsScreen {...props} health={healthy} error="Refresh failed" />);
    expect(screen.queryByText('All checks passed')).toBeNull();
  });

  it('includes an offline printer in the overview and avoids guessing margins', () => {
    render(
      <AdminSettingsScreen
        {...props}
        printerHealth={{
          status: 'offline',
          message: 'Printer offline.',
          queuedCount: 0,
          attentionCount: 0,
          printerName: 'Photo printer',
          checkedAt: 1,
        }}
      />,
    );
    expect(screen.getByText('2 systems need attention')).toBeVisible();
    expect(screen.getByText('Printer offline.')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: 'Printer' }));
    expect(screen.getByText(/Choose a printer to check paper sizes/)).toBeInTheDocument();
  });

  it('validates LAN port range before saving', async () => {
    const user = userEvent.setup();
    render(
      <AdminSettingsScreen
        {...props}
        settings={{ ...SETTINGS, lan: { ...SETTINGS.lan, enabled: true } }}
      />,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Network' }));
    const portInput = screen.getByLabelText('Port');
    fireEvent.change(portInput, { target: { value: '80' } });
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(
      (await screen.findAllByRole('alert')).some((alert) =>
        alert.textContent.includes('LAN port must be between 1024 and 65535.'),
      ),
    ).toBe(true);
    expect(props.onSaveSettings).not.toHaveBeenCalled();
  });

  it('keeps retention read-only and passcode inputs aligned to 8 to 64 characters', () => {
    render(<AdminSettingsScreen {...props} />);
    expect(screen.getByText(/Photos 60 days · Links 30 days/)).toBeVisible();
    expect(screen.queryByRole('spinbutton', { name: /retention/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Security & Cloud' }));
    expect(screen.getByLabelText('Current passcode')).toHaveAttribute('maxLength', '64');
    expect(screen.getByLabelText('New passcode')).toHaveAttribute('maxLength', '64');
    expect(screen.getByLabelText('Confirm passcode')).toHaveAttribute('maxLength', '64');
  });

  it('rejects blank recruitment button text', async () => {
    const user = userEvent.setup();
    const onSaveSettings = vi.fn();
    render(<AdminSettingsScreen {...props} onSaveSettings={onSaveSettings} />);
    fireEvent.click(screen.getByRole('link', { name: 'Network' }));
    const input = screen.getByLabelText('Recruitment button text');

    fireEvent.change(input, { target: { value: '   ' } });
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(
      (await screen.findAllByRole('alert')).some((alert) =>
        alert.textContent.includes('1–80 characters'),
      ),
    ).toBe(true);
    expect(onSaveSettings).not.toHaveBeenCalled();
  });

  it('trims and saves valid Unicode recruitment button text', async () => {
    const user = userEvent.setup();
    const onSaveSettings = vi.fn();
    render(<AdminSettingsScreen {...props} onSaveSettings={onSaveSettings} />);
    fireEvent.click(screen.getByRole('link', { name: 'Network' }));
    fireEvent.change(screen.getByLabelText('Recruitment button text'), {
      target: { value: '  Sumali sa ministeryo 🙌  ' },
    });
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ recruitmentButtonText: 'Sumali sa ministeryo 🙌' }),
    );
  });

  it('validates capture countdown bounds, saves capture settings with expectedRevision, and opens Frame Editor', async () => {
    const user = userEvent.setup();
    const onSaveCaptureSettings = vi.fn();
    const onOpenFrameEditor = vi.fn();
    const fourSlotFrame = {
      ...FRAME,
      name: '4R Celebration',
      slots: [
        ...FRAME.slots,
        {
          slotIndex: 4,
          zIndex: 3,
          name: 'Photo 4',
          x: 0.5,
          y: 0.5,
          width: 0.4,
          height: 0.4,
          rotation: 0,
          layerPlacement: 'behind-frame' as const,
          cropMode: 'crop-to-fill' as const,
        },
      ],
    };

    render(
      <AdminSettingsScreen
        {...props}
        onOpenFrameEditor={onOpenFrameEditor}
        onSaveCaptureSettings={onSaveCaptureSettings}
        settings={{ ...SETTINGS, activeFrame: fourSlotFrame }}
      />,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Capture' }));
    expect(screen.getByTestId('capture-active-frame')).toHaveTextContent(
      '4R Celebration (4 slots)',
    );
    const saveButton = screen.getByTestId('save-capture-settings');
    expect(saveButton).toBeDisabled();

    const countdownInput = screen.getByTestId('capture-countdown-seconds');
    fireEvent.change(countdownInput, { target: { value: '0' } });
    expect(saveButton).toBeDisabled();
    expect(screen.getByText(/between 1 and 30 seconds/i)).toBeVisible();

    fireEvent.change(countdownInput, { target: { value: '31' } });
    expect(saveButton).toBeDisabled();

    fireEvent.change(countdownInput, { target: { value: '8.5' } });
    expect(saveButton).toBeDisabled();

    fireEvent.change(countdownInput, { target: { value: '12' } });
    expect(saveButton).toBeEnabled();

    await user.click(screen.getByTestId('capture-review-mode'));
    await user.click(await screen.findByRole('option', { name: 'Continuous shooting' }));

    await user.click(saveButton);
    expect(onSaveCaptureSettings).toHaveBeenCalledWith({
      countdownSeconds: 12,
      reviewMode: 'continuous',
      expectedRevision: SETTINGS.revision,
    });

    await user.click(screen.getByTestId('open-frame-editor-from-capture'));
    expect(onOpenFrameEditor).toHaveBeenCalledOnce();
  });

  it('uses singular queue grammar and warning/ok certificate states', () => {
    const failedJob = {
      id: 'job-1',
      sessionId: 'session-1',
      state: 'failed' as const,
      attemptCount: 2,
      automaticRetryIndex: 1,
      nextAttemptAt: null,
      lastErrorCode: 'network',
      lastErrorMessage: 'Offline',
      previewUrl: '/mock/photo-1.jpg',
      capturedAt: 1_700_000_000_000,
      frameName: 'Test Frame',
      createdAt: 1,
      updatedAt: 2,
    };
    const { rerender } = render(<AdminSettingsScreen {...props} jobs={[failedJob]} />);
    fireEvent.click(screen.getByRole('link', { name: 'Upload queue' }));
    expect(screen.getByText('1 failed photo needs cloud upload.')).toBeVisible();
    expect(screen.getByText('1 pending / failed')).toBeVisible();
    expect(screen.getByAltText('Test Frame photo preview')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Network' }));
    expect(screen.getByText('TLS certificate required before LAN access')).toHaveClass(
      'certificate-state--warning',
    );

    rerender(
      <AdminSettingsScreen
        {...props}
        jobs={[failedJob]}
        settings={{ ...SETTINGS, lan: { ...SETTINGS.lan, tlsConfigured: true } }}
      />,
    );
    expect(screen.getByText('TLS certificate configured')).toHaveClass('certificate-state--ok');
  });

  it('shows cloud credentials and reveal toggles only when healthy, and clears keys with degraded warning otherwise', async () => {
    const user = userEvent.setup();
    const healthyHealth: AdminHealth = {
      ...HEALTH,
      cloud: {
        state: 'healthy',
        code: null,
        message: 'Cloud authentication is ready.',
        checkedAt: 1,
      },
    };
    const healthySettings: AdminSettings = {
      ...SETTINGS,
      supabaseUrl: 'https://demo.supabase.co',
      supabasePublishableKey: 'sb_publishable_secret_key',
      boothAccountEmail: 'booth@example.org',
      boothAccountPassword: 'booth-secret-password',
    };

    const { rerender } = render(
      <AdminSettingsScreen {...props} health={healthyHealth} settings={healthySettings} />,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Security & Cloud' }));

    expect(screen.getByLabelText('Supabase project URL')).toHaveValue('https://demo.supabase.co');
    const keyInput = screen.getByLabelText('Supabase publishable / anon key');
    const passwordInput = screen.getByLabelText('Booth account password');
    expect(keyInput).toHaveAttribute('type', 'password');
    expect(keyInput).toHaveValue('sb_publishable_secret_key');
    expect(screen.getByLabelText('Booth account email')).toHaveValue('booth@example.org');
    expect(passwordInput).toHaveAttribute('type', 'password');
    expect(passwordInput).toHaveValue('booth-secret-password');

    await user.click(screen.getByRole('button', { name: 'Show publishable key' }));
    expect(keyInput).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Show booth password' }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    rerender(
      <AdminSettingsScreen
        {...props}
        health={{
          ...HEALTH,
          cloud: {
            state: 'degraded',
            code: 'auth_required',
            message: 'Token expired.',
            checkedAt: 2,
          },
        }}
        settings={{
          ...SETTINGS,
          supabaseUrl: null,
          supabasePublishableKey: null,
          boothAccountEmail: null,
          boothAccountPassword: null,
        }}
      />,
    );

    expect(screen.getByLabelText('Supabase project URL')).toHaveValue('');
    expect(screen.getByLabelText('Supabase publishable / anon key')).toHaveValue('');
    expect(screen.getByLabelText('Booth account email')).toHaveValue('');
    expect(screen.getByLabelText('Booth account password')).toHaveValue('');
    expect(screen.queryByRole('button', { name: /publishable key/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /booth password/i })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/cloud delivery is degraded/i);
  });

  it('hides succeeded jobs in Upload queue and shows failed photo thumbnails', () => {
    const succeededJob = {
      id: 'job-ok',
      sessionId: 'session-ok',
      state: 'succeeded' as const,
      attemptCount: 1,
      automaticRetryIndex: 0,
      nextAttemptAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      previewUrl: '/mock/ok.jpg',
      capturedAt: 1_700_000_000_000,
      frameName: 'Done Frame',
      createdAt: 1,
      updatedAt: 2,
    };
    const failedJob1 = {
      id: 'job-fail-1',
      sessionId: 'session-fail-1',
      state: 'failed' as const,
      attemptCount: 2,
      automaticRetryIndex: 2,
      nextAttemptAt: null,
      lastErrorCode: 'local_only',
      lastErrorMessage: 'Saved locally only. Connect cloud delivery and retry.',
      previewUrl: '/mock/fail.jpg',
      capturedAt: 1_700_000_000_000,
      frameName: 'Failed Frame',
      createdAt: 1,
      updatedAt: 3,
    };
    const failedJob2 = {
      ...failedJob1,
      id: 'job-fail-2',
      sessionId: 'session-fail-2',
      frameName: 'Failed Frame 2',
    };

    render(<AdminSettingsScreen {...props} jobs={[succeededJob, failedJob1, failedJob2]} />);
    fireEvent.click(screen.getByRole('link', { name: 'Upload queue' }));

    expect(screen.getByAltText('Failed Frame photo preview')).toBeInTheDocument();
    expect(screen.queryByAltText('Done Frame photo preview')).not.toBeInTheDocument();
    expect(
      screen.getAllByText('Saved locally only. Connect cloud delivery and retry.').length,
    ).toBe(2);
    expect(screen.getByRole('button', { name: /retry all failed/i })).toBeEnabled();
  });

  it('verifies Google Photos auth status with verifyAuth and keeps Re-authorize visible when token expired', async () => {
    const user = userEvent.setup();
    const getGooglePhotosStatus = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: {
          config: {
            connectedEmail: 'booth@example.org',
            albumId: 'album-1',
            albumTitle: 'Event Album',
            albumShareUrl: null,
            enabled: true,
          },
          stats: { syncedCount: 10, pendingCount: 0, failedCount: 2, lastSyncedAt: null },
          hasRefreshToken: true,
          hasCredentials: true,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: {
          config: {
            connectedEmail: 'booth@example.org',
            albumId: 'album-1',
            albumTitle: 'Event Album',
            albumShareUrl: null,
            enabled: true,
          },
          stats: { syncedCount: 10, pendingCount: 0, failedCount: 2, lastSyncedAt: null },
          hasRefreshToken: true,
          hasCredentials: true,
          authValid: false,
          authError: 'Token expired or revoked.',
        },
      });
    const listGooglePhotosAlbums = vi.fn().mockResolvedValue({
      ok: true,
      data: [{ id: 'album-1', title: 'Event Album', shareUrl: null }],
    });
    const previousBridge = window.graceBooth;
    window.graceBooth = {
      admin: {
        getGooglePhotosStatus,
        listGooglePhotosAlbums,
      },
    } as unknown as NonNullable<typeof window.graceBooth>;

    try {
      render(<AdminSettingsScreen {...props} />);
      fireEvent.click(screen.getByRole('link', { name: 'Google Photos' }));
      expect(await screen.findByText('booth@example.org')).toBeVisible();

      await user.click(screen.getByRole('button', { name: /check auth status/i }));
      expect(getGooglePhotosStatus).toHaveBeenLastCalledWith({ verifyAuth: true });
      expect(
        await screen.findByText(
          /google photos authorization needs attention: token expired or revoked/i,
        ),
      ).toBeVisible();
      expect(screen.getByRole('button', { name: /re-authorize/i })).toBeVisible();

      await user.click(screen.getByRole('button', { name: /browse my google albums/i }));
      expect(await screen.findByRole('button', { name: /refresh google albums/i })).toBeVisible();
    } finally {
      if (previousBridge === undefined) {
        delete window.graceBooth;
      } else {
        window.graceBooth = previousBridge;
      }
    }
  });

  it('shows 2nd monitor connection status in Displays and disables swap when only one display is connected', async () => {
    const getDisplays = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: [{ id: 1, label: 'Primary Display', width: 1920, height: 1080, isPrimary: true }],
      })
      .mockResolvedValueOnce({
        ok: true,
        data: [
          { id: 1, label: 'Primary Display', width: 1920, height: 1080, isPrimary: true },
          { id: 2, label: 'External Display', width: 1920, height: 1080, isPrimary: false },
        ],
      });
    const previousBridge = window.graceBooth;
    window.graceBooth = {
      admin: {
        getDisplays,
      },
    } as unknown as NonNullable<typeof window.graceBooth>;

    try {
      const { unmount } = render(<AdminSettingsScreen {...props} />);
      fireEvent.click(screen.getByRole('link', { name: 'Displays' }));
      expect(await screen.findByText('No second monitor connected')).toBeVisible();
      expect(screen.getByRole('button', { name: /swap displays/i })).toBeDisabled();
      unmount();

      render(<AdminSettingsScreen {...props} />);
      fireEvent.click(screen.getByRole('link', { name: 'Displays' }));
      expect(await screen.findByText('2nd monitor connected')).toBeVisible();
      expect(screen.getByRole('button', { name: /swap displays/i })).toBeEnabled();
    } finally {
      if (previousBridge === undefined) {
        delete window.graceBooth;
      } else {
        window.graceBooth = previousBridge;
      }
    }
  });

  it('preserves locally picked Google Photos album and toggle across status polls while updating shared email and stats', async () => {
    const user = userEvent.setup();
    const getGooglePhotosStatus = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        config: {
          connectedEmail: 'shared@example.org',
          albumId: 'other_laptop_album',
          albumTitle: 'Other Laptop Album',
          albumShareUrl: 'https://photos.app.goo.gl/other',
          enabled: false,
        },
        stats: { syncedCount: 4, pendingCount: 1, failedCount: 0, lastSyncedAt: null },
        hasRefreshToken: true,
        hasCredentials: true,
      },
    });
    const listGooglePhotosAlbums = vi.fn().mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'album_laptop_b',
          title: 'Laptop B Gala',
          shareUrl: 'https://photos.app.goo.gl/laptop-b',
        },
      ],
    });
    const previousBridge = window.graceBooth;
    window.graceBooth = {
      admin: {
        getGooglePhotosStatus,
        listGooglePhotosAlbums,
      },
    } as unknown as NonNullable<typeof window.graceBooth>;

    try {
      render(<AdminSettingsScreen {...props} />);

      fireEvent.click(screen.getByRole('link', { name: 'Google Photos' }));
      expect(await screen.findByText('shared@example.org')).toBeVisible();
      expect(screen.getByText('4')).toBeVisible();

      const syncSwitch = screen.getByRole('switch', {
        name: /enable google photos live sync/i,
      });
      await user.click(syncSwitch);
      expect(syncSwitch).toHaveAttribute('aria-checked', 'true');

      await user.click(screen.getByRole('button', { name: /browse my google albums/i }));
      await user.click(await screen.findByRole('button', { name: /laptop b gala/i }));
      expect(screen.getByText(/active target album \(this laptop\):/i)).toHaveTextContent(
        'Laptop B Gala',
      );

      getGooglePhotosStatus.mockResolvedValueOnce({
        ok: true,
        data: {
          config: {
            connectedEmail: 'updated-shared@example.org',
            albumId: 'remote_clobber_album',
            albumTitle: 'Remote Clobber Album',
            albumShareUrl: 'https://photos.app.goo.gl/clobber',
            enabled: false,
          },
          stats: { syncedCount: 9, pendingCount: 0, failedCount: 0, lastSyncedAt: null },
          hasRefreshToken: true,
          hasCredentials: true,
        },
      });

      await user.click(screen.getByRole('button', { name: /check auth status/i }));

      expect(await screen.findByText('updated-shared@example.org')).toBeVisible();
      expect(screen.getByText('9')).toBeVisible();
      expect(syncSwitch).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByText(/active target album \(this laptop\):/i)).toHaveTextContent(
        'Laptop B Gala',
      );
      expect(screen.queryByText('Remote Clobber Album')).not.toBeInTheDocument();
    } finally {
      if (previousBridge === undefined) {
        delete window.graceBooth;
      } else {
        window.graceBooth = previousBridge;
      }
    }
  });

  it('persists the Google Photos live sync toggle immediately while preserving connectedEmail', async () => {
    const user = userEvent.setup();
    const getGooglePhotosStatus = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        config: {
          connectedEmail: 'photos@example.org',
          albumId: 'album_event_2026',
          albumTitle: 'Event 2026',
          albumShareUrl: 'https://photos.app.goo.gl/event2026',
          enabled: false,
        },
        stats: { syncedCount: 2, pendingCount: 0, failedCount: 0, lastSyncedAt: null },
        hasRefreshToken: true,
        hasCredentials: true,
      },
    });
    const saveGooglePhotosConfig = vi.fn().mockResolvedValue({ ok: true, data: undefined });
    const previousBridge = window.graceBooth;
    window.graceBooth = {
      admin: {
        getGooglePhotosStatus,
        saveGooglePhotosConfig,
      },
    } as unknown as NonNullable<typeof window.graceBooth>;

    try {
      render(
        <AdminSettingsScreen
          {...props}
          settings={{
            ...SETTINGS,
            googlePhotos: {
              connectedEmail: 'photos@example.org',
              albumId: 'album_event_2026',
              albumTitle: 'Event 2026',
              albumShareUrl: 'https://photos.app.goo.gl/event2026',
              enabled: false,
            },
          }}
        />,
      );

      fireEvent.click(screen.getByRole('link', { name: 'Google Photos' }));
      expect(await screen.findByText('photos@example.org')).toBeVisible();

      const syncSwitch = screen.getByRole('switch', {
        name: /enable google photos live sync/i,
      });
      await user.click(syncSwitch);

      expect(syncSwitch).toHaveAttribute('aria-checked', 'true');
      expect(saveGooglePhotosConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          enabled: true,
          connectedEmail: 'photos@example.org',
        }),
      );
    } finally {
      if (previousBridge === undefined) {
        delete window.graceBooth;
      } else {
        window.graceBooth = previousBridge;
      }
    }
  });
});

describe('FrameImportDialog', () => {
  const candidate = {
    candidateId: 'candidate-1',
    suggestedName: 'Celebration 4R',
    width: 1800,
    height: 1200,
    byteSize: 120_000,
  };

  it('validates blank name and out-of-range shot count inline, dismisses via close button once, and submits trimmed values', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    render(
      <FrameImportDialog
        busy={false}
        candidate={candidate}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );

    const nameInput = screen.getByLabelText('Frame name');
    const shotsInput = screen.getByLabelText('Shots / slots');
    const submitButton = screen.getByRole('button', { name: 'Add frame' });

    fireEvent.change(nameInput, { target: { value: '   ' } });
    expect(screen.getByText('Enter a frame name.')).toBeVisible();
    expect(submitButton).toBeDisabled();

    fireEvent.change(nameInput, { target: { value: '  Gala 4R  ' } });
    fireEvent.change(shotsInput, { target: { value: '12' } });
    expect(screen.getByText('Enter a whole number between 1 and 10.')).toBeVisible();
    expect(submitButton).toBeDisabled();

    fireEvent.change(shotsInput, { target: { value: '4' } });
    expect(submitButton).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(onCancel).toHaveBeenCalledOnce();

    await user.click(submitButton);
    expect(onConfirm).toHaveBeenCalledWith('Gala 4R', 4);
  });
});

describe('PasscodeDialog tone and validation attributes', () => {
  it('forwards tone to DialogPopup and links validation errors to both bootstrap inputs', async () => {
    const user = userEvent.setup();
    render(
      <PasscodeDialog
        dismissible={false}
        mode="bootstrap"
        onCancel={() => undefined}
        onSubmit={() => undefined}
        tone="dark"
      />,
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('data-tone', 'dark');

    await user.type(screen.getByLabelText('Passcode'), 'abcdefgh');
    await user.type(screen.getByLabelText('Confirm passcode'), 'ijklmnop');
    await user.click(screen.getByRole('button', { name: 'Save passcode' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Passcodes do not match.');
    const confirmInput = screen.getByLabelText('Confirm passcode');
    expect(confirmInput).toHaveAttribute('aria-invalid', 'true');
    expect(confirmInput.getAttribute('aria-describedby')?.split(/\s+/)).toContain(alert.id);
    expect(
      screen.getByLabelText('Passcode').getAttribute('aria-describedby')?.split(/\s+/),
    ).toContain(alert.id);
  });
});

describe('guest-safe state helpers', () => {
  it('maps recovery variants deterministically', () => {
    expect(recoveryVariantFor('camera_error', null)).toBe('camera');
    expect(recoveryVariantFor('upload_failed', null)).toBe('upload');
    expect(recoveryVariantFor('interrupted', 'interrupted')).toBe('interrupted');
  });

  it('filters paths and credential-like technical messages from guest copy', () => {
    expect(safeGuestMessage('C:\\Users\\operator\\secret.jpg', 'Safe fallback')).toBe(
      'Safe fallback',
    );
    expect(safeGuestMessage('Bearer private-value', 'Safe fallback')).toBe('Safe fallback');
    expect(safeGuestMessage('Your photo is safe on this booth.', 'Safe fallback')).toBe(
      'Your photo is safe on this booth.',
    );
  });
});

describe('empty frame library states', () => {
  it('renders neutral setup copy and alert message on AttractScreen when shotCount is undefined', () => {
    render(
      <AttractScreen
        cameraMessage="No photo frames are configured yet. Open Admin -> Frame Editor to add a frame."
        canStart={false}
        onOpenAdmin={() => undefined}
        onStart={() => undefined}
      />,
    );
    expect(screen.getByText('No frame configured yet.')).toBeVisible();
    expect(screen.queryByText(/three photos/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start photo session/i })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No photo frames are configured yet. Open Admin -> Frame Editor to add a frame.',
    );
    expect(screen.getByRole('button', { name: 'Admin' })).toBeEnabled();
  });

  it('disables confirmation and shows a message on ReviewScreen when no frames are available', () => {
    render(
      <ReviewScreen
        canAccept
        canRetake
        captureUrls={['/a.jpg', '/b.jpg', '/c.jpg']}
        frames={[]}
        onAccept={() => undefined}
        onRetake={() => undefined}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No compatible frames are available for this session.',
    );
    expect(screen.getByRole('button', { name: /use these photos/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /all layouts/i })).not.toBeInTheDocument();
  });

  it('shows import error and status banners in FrameEditor even when the frame library is empty', () => {
    render(
      <FrameEditor
        error="Only transparent PNG frames are supported."
        frames={[]}
        onAddFrame={() => undefined}
        onDeleteFrame={() => undefined}
        onMoveFrame={() => undefined}
        onSave={() => undefined}
        status="Frame deleted from the library."
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Only transparent PNG frames are supported.',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Frame deleted from the library.');
    expect(screen.getByText(/add a frame to begin configuring/i)).toBeVisible();
  });

  it('selects activeFrameId on mount and scrolls it into view inside FrameEditor', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });

    render(
      <FrameEditor
        activeFrameId={FRAME_2.id}
        frames={[FRAME, FRAME_2]}
        onAddFrame={() => undefined}
        onDeleteFrame={() => undefined}
        onMoveFrame={() => undefined}
        onSave={() => undefined}
      />,
    );

    expect(screen.getByTestId('frame-item-2')).toHaveAttribute('aria-pressed', 'true');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest' });
  });

  it('renders empty active frame copy safely in AdminSettings and CaptureSettingsCard', () => {
    render(
      <AdminSettingsScreen
        health={HEALTH}
        jobs={[]}
        onChangePasscode={() => undefined}
        onChooseLanCertificate={() => undefined}
        onConnectCloud={() => undefined}
        onRefresh={() => undefined}
        onSaveSettings={() => undefined}
        settings={{ ...SETTINGS, activeFrame: null, frames: [] }}
      />,
    );
    expect(screen.getByText(/none configured/i)).toBeVisible();
    expect(screen.getByText(/add a frame in frame editor/i)).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: 'Capture' }));
    expect(screen.getByTestId('capture-active-frame')).toHaveTextContent(
      'No active frame configured',
    );
    expect(
      screen.getByText(/import a frame in frame editor before starting guest sessions/i),
    ).toBeVisible();
  });
});

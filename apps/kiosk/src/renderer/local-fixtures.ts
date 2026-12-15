import type { FrameLayout } from '@grace-booth/shared';

export const LOCAL_FIXTURES = {
  countdownAudio: '/audio/countdown.wav',
  mockPhotos: ['/mock/photo-1.jpg', '/mock/photo-2.jpg', '/mock/photo-3.jpg', '/mock/photo-4.jpg'],
  shutterAudio: '/audio/shutter.wav',
  ministryIdleBackground: '/backgrounds/ministry-idle.jpg',
} as const;

export const DEFAULT_FRAME_LAYOUT = [
  {
    slotIndex: 1,
    zIndex: 0,
    name: 'Photo 1',
    x: 0.25,
    y: 0.295556,
    width: 0.538333,
    height: 0.142778,
    rotation: 0,
    layerPlacement: 'behind-frame',
    cropMode: 'crop-to-fill',
  },
  {
    slotIndex: 2,
    zIndex: 1,
    name: 'Photo 2',
    x: 0.138333,
    y: 0.491667,
    width: 0.553333,
    height: 0.147778,
    rotation: 0,
    layerPlacement: 'behind-frame',
    cropMode: 'crop-to-fill',
  },
  {
    slotIndex: 3,
    zIndex: 2,
    name: 'Photo 3',
    x: 0.271667,
    y: 0.742778,
    width: 0.465,
    height: 0.126667,
    rotation: 0,
    layerPlacement: 'behind-frame',
    cropMode: 'crop-to-fill',
  },
] satisfies FrameLayout;

export const ANNIVERSARY_FRAME_LAYOUT = [
  {
    slotIndex: 1,
    zIndex: 0,
    name: 'Photo 1',
    x: 0.068333,
    y: 0.28,
    width: 0.86,
    height: 0.166111,
    rotation: 0,
    layerPlacement: 'behind-frame',
    cropMode: 'crop-to-fill',
  },
  {
    slotIndex: 2,
    zIndex: 1,
    name: 'Photo 2',
    x: 0.065,
    y: 0.487778,
    width: 0.86,
    height: 0.166667,
    rotation: 0,
    layerPlacement: 'behind-frame',
    cropMode: 'crop-to-fill',
  },
  {
    slotIndex: 3,
    zIndex: 2,
    name: 'Photo 3',
    x: 0.068333,
    y: 0.696667,
    width: 0.86,
    height: 0.166667,
    rotation: 0,
    layerPlacement: 'behind-frame',
    cropMode: 'crop-to-fill',
  },
] satisfies FrameLayout;

export function buildFixtureFrameOverlay(options: {
  width: number;
  height: number;
  slots: FrameLayout;
  background?: string;
  accent?: string;
  label?: string;
}): string {
  const { width, height, slots, background = '#f8f5ef', accent = '#0b3d91', label } = options;
  const cutouts = slots
    .map(
      (slot) =>
        `<rect x="${Math.round(slot.x * width)}" y="${Math.round(slot.y * height)}" width="${Math.round(slot.width * width)}" height="${Math.round(slot.height * height)}" fill="black"/>`,
    )
    .join('');
  const border = Math.max(8, Math.round(Math.min(width, height) * 0.015));
  const titleMarkup = label
    ? `<text x="${Math.round(width / 2)}" y="${Math.round(height - border * 2)}" text-anchor="middle" fill="${accent}" font-family="system-ui, sans-serif" font-size="${Math.max(18, Math.round(Math.min(width, height) * 0.036))}" font-weight="700">${escapeXml(label)}</text>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><mask id="m"><rect width="100%" height="100%" fill="white"/>${cutouts}</mask></defs><rect width="100%" height="100%" fill="${background}" mask="url(#m)"/><rect x="${border}" y="${border}" width="${width - border * 2}" height="${height - border * 2}" fill="none" stroke="${accent}" stroke-width="${Math.max(4, Math.round(border * 0.4))}"/>${titleMarkup}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const FIXTURE_STRIP_FRAME_URL = buildFixtureFrameOverlay({
  width: 600,
  height: 1_800,
  slots: DEFAULT_FRAME_LAYOUT,
  background: '#f8f5ef',
  accent: '#0b3d91',
  label: 'GRACE BOOTH',
});

export const FIXTURE_ALT_STRIP_FRAME_URL = buildFixtureFrameOverlay({
  width: 600,
  height: 1_800,
  slots: ANNIVERSARY_FRAME_LAYOUT,
  background: '#fdf8ee',
  accent: '#8b5e34',
  label: 'KEEPSAKE STRIP',
});

export function mockPhotoFor(slotIndex: number): string {
  const photos = LOCAL_FIXTURES.mockPhotos;
  const normalized = Math.max(1, Math.trunc(slotIndex)) - 1;
  return photos[normalized % photos.length] ?? photos[0];
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

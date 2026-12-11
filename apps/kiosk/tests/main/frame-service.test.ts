import { randomUUID } from 'node:crypto';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { FrameService, createStarterSlots } from '../../src/main/frame/frame-service.js';
import type { ImageProcessor } from '../../src/main/image/image-worker-client.js';
import { createTestStore } from './helpers.js';

async function syntheticTransparentPng(width: number, height: number, tint = '#0b3d91'): Promise<Buffer> {
  const border = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="12" y="12" width="${width - 24}" height="${height - 24}" fill="none" stroke="${tint}" stroke-width="24"/></svg>`,
  );
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: border }])
    .png()
    .toBuffer();
}

function realMetadataProcessor(): ImageProcessor {
  return {
    process: () => Promise.reject(new Error('not used')),
    validateSourceJpeg: () => Promise.reject(new Error('not used')),
    normalizeFramePng: async (bytes) => {
      const meta = await sharp(bytes).metadata();
      return {
        bytes: Buffer.from(bytes),
        width: meta.width,
        height: meta.height,
      };
    },
    createThumbnail: () => Promise.reject(new Error('not used')),
    close: () => Promise.resolve(),
  };
}

describe('frame library contract', () => {
  it('starts with an empty library and null active frame on a fresh database', () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      expect(service.listFrames()).toEqual([]);
      expect(service.getFrameSummaries()).toEqual([]);
      expect(service.getDefaultFrame()).toBeNull();
      expect(store.repository.getActiveFrame()).toBeNull();
    } finally {
      store.close();
    }
  });

  it('accepts a decoded transparent square frame and activates it when library was empty', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png = await syntheticTransparentPng(1_000, 1_000);
      const slots = createStarterSlots(3, 1_000, 1_000);
      const frame = await service.importFrame('square', png, slots);
      expect(frame.width).toBe(1_000);
      expect(frame.height).toBe(1_000);
      expect(store.repository.getActiveFrame()?.id).toBe(frame.id);
    } finally {
      store.close();
    }
  });

  it('accepts a 3:2 landscape aspect and generates 3 starter slots when slots are omitted', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png = await syntheticTransparentPng(900, 600);
      const frame = await service.importFrame('landscape', png);
      expect(frame.width / frame.height).toBeCloseTo(1.5);
      expect(frame.slots).toHaveLength(3);
      for (const slot of frame.slots) {
        expect(slot.x + slot.width).toBeLessThanOrEqual(1);
        expect(slot.y + slot.height).toBeLessThanOrEqual(1);
      }
    } finally {
      store.close();
    }
  });

  it('preserves near-1:3 dimensions without stretching', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png = await syntheticTransparentPng(400, 1_199);
      const frame = await service.importFrame('near aspect', png);
      expect(frame.width).toBe(400);
      expect(frame.height).toBe(1_199);
    } finally {
      store.close();
    }
  });

  it('accepts one through ten sequential slots and rejects invalid layouts', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png = await syntheticTransparentPng(400, 1_200);
      const twoSlot = await service.importFrame(
        'two slots',
        png,
        createStarterSlots(2, 400, 1_200),
      );
      expect(twoSlot.slots).toHaveLength(2);
      await expect(service.importFrame('bad slots', png, [] as never)).rejects.toThrow();
      const tenSlot = await service.importFrame(
        'ten slots',
        png,
        createStarterSlots(10, 400, 1_200),
      );
      expect(tenSlot.slots).toHaveLength(10);
    } finally {
      store.close();
    }
  });

  it('stores every imported frame independently and supports layout edits and activation', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png1 = await syntheticTransparentPng(400, 1_200, '#0b3d91');
      const png2 = await syntheticTransparentPng(400, 1_200, '#8b5e34');
      const frame1 = await service.importFrame('Library A', png1);
      const frame2 = await service.importFrame('Library B', png2);

      expect(frame1.id).not.toBe(frame2.id);
      expect(service.listFrames().map((frame) => frame.id)).toEqual([frame1.id, frame2.id]);
      expect(store.repository.getActiveFrame()?.id).toBe(frame1.id);

      service.activateFrame(frame2.id);
      expect(store.repository.getActiveFrame()?.id).toBe(frame2.id);

      const updatedSlots = frame2.slots.map((slot, index) =>
        index === 0 ? { ...slot, x: 0.1, width: 0.8 } : slot,
      );
      service.updateLayout(frame2.id, 'Renamed B', updatedSlots, frame2.revision);

      const reloaded = store.repository.getFrame(frame2.id);
      expect(reloaded?.name).toBe('Renamed B');
      expect(reloaded?.slots[0]?.x).toBe(0.1);
    } finally {
      store.close();
    }
  });

  it('moves frames up and down within the library ordering', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png = await syntheticTransparentPng(400, 1_200);
      const first = await service.importFrame('First', png);
      const second = await service.importFrame('Second', png);
      const third = await service.importFrame('Third', png);

      const movedDown = service.moveFrame(first.id, 'down');
      expect(movedDown.map((frame) => frame.id)).toEqual([second.id, first.id, third.id]);

      const movedUp = service.moveFrame(first.id, 'up');
      expect(movedUp.map((frame) => frame.id)).toEqual([first.id, second.id, third.id]);

      expect(service.moveFrame(third.id, 'down')).toHaveLength(3);
      expect(service.moveFrame(first.id, 'up')).toHaveLength(3);
    } finally {
      store.close();
    }
  });

  it('archives removed frames including the last remaining frame and transitions cleanly to empty', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png1 = await syntheticTransparentPng(400, 1_200, '#111111');
      const png2 = await syntheticTransparentPng(400, 1_200, '#222222');
      const png3 = await syntheticTransparentPng(400, 1_200, '#333333');
      const disposable = await service.importFrame('Disposable', png1);
      const used = await service.importFrame('Used', png2);
      const last = await service.importFrame('Last', png3);

      const sessionId = randomUUID();
      store.repository.createSession(sessionId, 1_000);
      store.database.raw
        .prepare("UPDATE sessions SET state = 'final', selected_frame_id = ? WHERE id = ?")
        .run(used.id, sessionId);

      const afterArchive = service.deleteFrame(used.id);
      expect(afterArchive.map((frame) => frame.id)).toEqual([disposable.id, last.id]);
      expect(store.repository.getFrame(used.id)?.archived).toBe(true);

      const remaining = service.deleteFrame(disposable.id);
      expect(remaining.map((frame) => frame.id)).toEqual([last.id]);
      expect(store.repository.getActiveFrame()?.id).toBe(last.id);

      const empty = service.deleteFrame(last.id);
      expect(empty).toEqual([]);
      expect(service.listFrames()).toEqual([]);
      expect(store.repository.getActiveFrame()).toBeNull();
      expect(store.repository.getSettings().activeFrameId).toBeNull();
      expect(store.repository.getSettings().collage2FrameId).toBeNull();
      expect(store.repository.getFrame(last.id)?.archived).toBe(true);
    } finally {
      store.close();
    }
  });

  it('replaces frame artwork while preserving ID, sortOrder, name, and slots', async () => {
    const store = createTestStore();
    const service = new FrameService(store.repository, store.vault, realMetadataProcessor());
    try {
      const png1 = await syntheticTransparentPng(400, 1_200, '#0b3d91');
      const png2 = await syntheticTransparentPng(400, 1_200, '#cc3311');
      const initial = await service.importFrame('Custom Frame', png1);
      expect(initial.revision).toBe(0);

      const replaced = await service.replaceFrameArtwork(initial.id, png2);
      expect(replaced.id).toBe(initial.id);
      expect(replaced.name).toBe(initial.name);
      expect(replaced.sortOrder).toBe(initial.sortOrder);
      expect(replaced.slots).toEqual(initial.slots);
      expect(replaced.revision).toBe(1);
      expect(replaced.sha256).not.toBe(initial.sha256);
    } finally {
      store.close();
    }
  });
});

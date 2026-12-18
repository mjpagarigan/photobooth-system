import { randomUUID } from 'node:crypto';

import type { FrameLayout, FrameSummary } from '@grace-booth/shared';
import { FrameLayoutSchema } from '@grace-booth/shared';

import type { LocalRepository, StoredFrame } from '../database/repositories.js';
import { AppError } from '../errors.js';
import type { ImageProcessor } from '../image/image-worker-client.js';
import type { PhotoVault } from '../storage/photo-vault.js';

export function createStarterSlots(count: number, width: number, height: number): FrameLayout {
  const safeCount = Math.max(1, Math.min(10, Math.trunc(count)));
  const inset = 0.04;
  const gutter = 0.025;
  const columns = Math.min(
    safeCount,
    Math.max(1, Math.ceil(Math.sqrt(safeCount * (width / height)))),
  );
  const rows = Math.ceil(safeCount / columns);
  const slotWidth = (1 - inset * 2 - gutter * (columns - 1)) / columns;
  const slotHeight = (1 - inset * 2 - gutter * (rows - 1)) / rows;
  return FrameLayoutSchema.parse(
    Array.from({ length: safeCount }, (_, index) => ({
      slotIndex: index + 1,
      zIndex: index,
      name: `Photo ${index + 1}`,
      x: inset + (index % columns) * (slotWidth + gutter),
      y: inset + Math.floor(index / columns) * (slotHeight + gutter),
      width: slotWidth,
      height: slotHeight,
      rotation: 0,
      layerPlacement: 'behind-frame',
      cropMode: 'crop-to-fill',
    })),
  );
}

export class FrameService {
  constructor(
    private readonly repository: LocalRepository,
    private readonly vault: PhotoVault,
    private readonly imageProcessor: ImageProcessor,
  ) {}

  async importFrame(name: string, bytes: Uint8Array, slots?: FrameLayout): Promise<StoredFrame> {
    const explicitSlots = slots === undefined ? null : FrameLayoutSchema.parse(slots);
    const normalized = await this.imageProcessor.normalizeFramePng(bytes);
    const validatedSlots =
      explicitSlots ?? createStarterSlots(3, normalized.width, normalized.height);
    const stored = this.vault.write('frames', normalized.bytes);
    const now = Date.now();
    const frame: Omit<StoredFrame, 'slots'> = {
      id: randomUUID(),
      name: sanitizeFrameName(name),
      encryptedPath: stored.relativePath,
      width: normalized.width,
      height: normalized.height,
      byteSize: stored.byteSize,
      sha256: stored.sha256,
      revision: 0,
      sortOrder: this.repository.nextSortOrder(),
      archived: false,
      createdAt: now,
      updatedAt: now,
    };
    try {
      this.repository.insertLibraryFrame(frame, validatedSlots);
    } catch (error) {
      this.vault.delete(stored.relativePath);
      throw error;
    }
    const saved = this.repository.getFrame(frame.id);
    if (!saved) throw new AppError('frame_missing', 'The frame could not be saved.');
    return saved;
  }

  async inspectFrame(
    bytes: Uint8Array,
  ): Promise<{ width: number; height: number; byteSize: number }> {
    const normalized = await this.imageProcessor.normalizeFramePng(bytes);
    return {
      width: normalized.width,
      height: normalized.height,
      byteSize: normalized.bytes.byteLength,
    };
  }

  listFrames(): StoredFrame[] {
    return this.repository.listFrames();
  }

  getFrameSummaries(): FrameSummary[] {
    return this.repository.listFrames().map((frame) => this.toSummary(frame));
  }

  getDefaultFrame(): StoredFrame | null {
    return this.repository.getActiveFrame();
  }

  updateLayout(
    frameId: string,
    name: string,
    slots: FrameLayout,
    expectedRevision: number,
  ): StoredFrame {
    return this.repository.updateFrameLayout(
      frameId,
      FrameLayoutSchema.parse(slots),
      expectedRevision,
      name,
    );
  }

  moveFrame(frameId: string, direction: 'up' | 'down'): StoredFrame[] {
    const frames = this.repository.listFrames();
    const index = frames.findIndex((frame) => frame.id === frameId);
    if (index === -1) throw new AppError('frame_missing', 'The selected frame no longer exists.');
    const neighbor = direction === 'up' ? frames[index - 1] : frames[index + 1];
    if (!neighbor) return frames;
    this.repository.swapFrameSortOrders(frameId, neighbor.id);
    return this.repository.listFrames();
  }

  deleteFrame(frameId: string): StoredFrame[] {
    const frame = this.repository.getFrame(frameId);
    if (!frame || frame.archived) {
      throw new AppError('frame_missing', 'The selected frame no longer exists.');
    }
    const activeFrames = this.repository.listFrames();
    const index = activeFrames.findIndex((candidate) => candidate.id === frameId);
    const replacement = activeFrames[index + 1] ?? activeFrames[index - 1] ?? null;
    this.repository.repointFramePointer(frameId, replacement?.id ?? null);
    this.repository.archiveFrame(frameId);
    return this.repository.listFrames();
  }

  activateFrame(frameId: string): StoredFrame {
    const frame = this.repository.getFrame(frameId);
    if (!frame || frame.archived) {
      throw new AppError('frame_missing', 'The selected frame no longer exists.');
    }
    this.repository.setCollageFrameId(1, frameId);
    return frame;
  }

  getFrameOptions(): [StoredFrame | null, StoredFrame | null] {
    const frames = this.repository.listFrames();
    return [frames[0] ?? null, frames[1] ?? null];
  }

  toSummary(frame: StoredFrame): FrameSummary {
    const slots =
      frame.slots.length > 1 && new Set(frame.slots.map((slot) => slot.zIndex)).size <= 1
        ? frame.slots.map((slot) => ({ ...slot, zIndex: slot.slotIndex - 1 }))
        : frame.slots;
    return {
      id: frame.id,
      name: frame.name,
      width: frame.width,
      height: frame.height,
      byteSize: frame.byteSize,
      mediaUrl: `grace-booth-media://asset/${frame.id}`,
      slots,
      revision: frame.revision,
      active: this.repository.getSettings().activeFrameId === frame.id,
    };
  }

  async replaceFrameArtwork(frameId: string, bytes: Uint8Array): Promise<StoredFrame> {
    const existing = this.repository.getFrame(frameId);
    if (!existing || existing.archived) {
      throw new AppError('frame_missing', 'The selected frame no longer exists.');
    }
    const normalized = await this.imageProcessor.normalizeFramePng(bytes);
    const stored = this.vault.write('frames', normalized.bytes);
    try {
      const updated = this.repository.updateFrameArtwork(existing.id, {
        encryptedPath: stored.relativePath,
        width: normalized.width,
        height: normalized.height,
        byteSize: stored.byteSize,
        sha256: stored.sha256,
      });
      try {
        this.vault.delete(existing.encryptedPath);
      } catch {
        // The updated row is authoritative; an already-missing superseded PNG is harmless.
      }
      return updated;
    } catch (error) {
      this.vault.delete(stored.relativePath);
      throw error;
    }
  }
}

function sanitizeFrameName(name: string): string {
  const trimmed = name.trim().replace(/\p{Cc}|[<>:"/\\|?*]/gu, '');
  return trimmed.slice(0, 120) || 'Grace Booth Frame';
}

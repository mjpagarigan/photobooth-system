import { describe, expect, it } from 'vitest';

import {
  FRAME_ARTWORK_Z_INDEX,
  FrameLayoutSchema,
  FrameSlotSchema,
  buildLayerStack,
  moveSlotInStack,
  moveSlotToStackIndex,
  normalizeSlotRotation,
  slotCssZIndex,
  type FrameLayout,
} from '../src/index.js';

function makeSlot(
  slotIndex: number,
  overrides: Partial<{
    zIndex: number;
    rotation: number;
    layerPlacement: 'behind-frame' | 'above-frame';
  }> = {},
) {
  return FrameSlotSchema.parse({
    slotIndex,
    zIndex: overrides.zIndex ?? slotIndex - 1,
    name: `Photo ${slotIndex}`,
    x: 0.1,
    y: 0.1,
    width: 0.4,
    height: 0.4,
    rotation: overrides.rotation ?? 0,
    layerPlacement: overrides.layerPlacement ?? 'behind-frame',
    cropMode: 'crop-to-fill',
  });
}

function stackOrderLabels(slots: FrameLayout): string[] {
  return buildLayerStack(slots).map((item) =>
    item.kind === 'frame-artwork' ? 'frame' : `slot-${item.slot.slotIndex}`,
  );
}

describe('FrameSlotSchema rotation and layerPlacement', () => {
  it('defaults rotation to 0 and layerPlacement to behind-frame when omitted', () => {
    const parsed = FrameSlotSchema.parse({
      slotIndex: 1,
      name: 'Photo 1',
      x: 0.1,
      y: 0.1,
      width: 0.5,
      height: 0.5,
      cropMode: 'crop-to-fill',
    });
    expect(parsed.rotation).toBe(0);
    expect(parsed.layerPlacement).toBe('behind-frame');
  });

  it('accepts boundary rotations from -180 to 180 and rejects invalid rotations or placements', () => {
    const base = {
      slotIndex: 1,
      name: 'Photo 1',
      x: 0.1,
      y: 0.1,
      width: 0.5,
      height: 0.5,
      cropMode: 'crop-to-fill' as const,
    };

    expect(FrameSlotSchema.parse({ ...base, rotation: -180 }).rotation).toBe(-180);
    expect(FrameSlotSchema.parse({ ...base, rotation: 180 }).rotation).toBe(180);
    expect(FrameSlotSchema.parse({ ...base, rotation: 22.5 }).rotation).toBe(22.5);
    expect(FrameSlotSchema.parse({ ...base, layerPlacement: 'above-frame' }).layerPlacement).toBe(
      'above-frame',
    );

    expect(() => FrameSlotSchema.parse({ ...base, rotation: -180.1 })).toThrow();
    expect(() => FrameSlotSchema.parse({ ...base, rotation: 180.1 })).toThrow();
    expect(() => FrameSlotSchema.parse({ ...base, rotation: Number.NaN })).toThrow();
    expect(() => FrameSlotSchema.parse({ ...base, rotation: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => FrameSlotSchema.parse({ ...base, layerPlacement: 'inside-frame' })).toThrow();
  });
});

describe('normalizeSlotRotation', () => {
  it('wraps degrees into [-180, 180], rounds to one decimal, and clears negative zero', () => {
    expect(Object.is(normalizeSlotRotation(-0), 0)).toBe(true);
    expect(Object.is(normalizeSlotRotation(-0.04), 0)).toBe(true);
    expect(Object.is(normalizeSlotRotation(-360), 0)).toBe(true);
    expect(normalizeSlotRotation(180)).toBe(180);
    expect(normalizeSlotRotation(-180)).toBe(-180);
    expect(normalizeSlotRotation(181)).toBe(-179);
    expect(normalizeSlotRotation(-181)).toBe(179);
    expect(normalizeSlotRotation(360)).toBe(0);
    expect(normalizeSlotRotation(540)).toBe(180);
    expect(normalizeSlotRotation(-540)).toBe(-180);
    expect(normalizeSlotRotation(30.149)).toBe(30.1);
    expect(normalizeSlotRotation(Number.NaN)).toBe(0);
  });
});

describe('frame layer stack ordering', () => {
  it('keeps behind-frame slots below FRAME_ARTWORK_Z_INDEX and above-frame slots above it', () => {
    const behind = makeSlot(1, { zIndex: 9, layerPlacement: 'behind-frame' });
    const above = makeSlot(2, { zIndex: 0, layerPlacement: 'above-frame' });
    expect(slotCssZIndex(behind)).toBeLessThan(FRAME_ARTWORK_Z_INDEX);
    expect(slotCssZIndex(above)).toBeGreaterThan(FRAME_ARTWORK_Z_INDEX);
  });

  it('moves a single slot across the frame artwork boundary and stops at limits', () => {
    const initial: FrameLayout = [makeSlot(1, { zIndex: 0, layerPlacement: 'behind-frame' })];
    expect(stackOrderLabels(initial)).toEqual(['slot-1', 'frame']);

    expect(moveSlotInStack(initial, 1, 'send-backward')).toEqual({ slots: initial, moved: false });
    expect(moveSlotInStack(initial, 1, 'send-to-back')).toEqual({ slots: initial, moved: false });

    const forward = moveSlotInStack(initial, 1, 'bring-forward');
    expect(forward.moved).toBe(true);
    expect(stackOrderLabels(forward.slots)).toEqual(['frame', 'slot-1']);
    expect(forward.slots[0]?.layerPlacement).toBe('above-frame');
    expect(forward.slots[0]?.zIndex).toBe(0);

    expect(moveSlotInStack(forward.slots, 1, 'bring-forward')).toEqual({
      slots: forward.slots,
      moved: false,
    });
    expect(moveSlotInStack(forward.slots, 1, 'bring-to-front')).toEqual({
      slots: forward.slots,
      moved: false,
    });

    const back = moveSlotInStack(forward.slots, 1, 'send-backward');
    expect(back.moved).toBe(true);
    expect(stackOrderLabels(back.slots)).toEqual(['slot-1', 'frame']);
    expect(back.slots[0]?.layerPlacement).toBe('behind-frame');

    const toFront = moveSlotInStack(initial, 1, 'bring-to-front');
    expect(toFront.moved).toBe(true);
    expect(stackOrderLabels(toFront.slots)).toEqual(['frame', 'slot-1']);

    const toBack = moveSlotInStack(toFront.slots, 1, 'send-to-back');
    expect(toBack.moved).toBe(true);
    expect(stackOrderLabels(toBack.slots)).toEqual(['slot-1', 'frame']);
  });

  it('steps slots across frame artwork in a three-slot frame with unique sequential zIndex values', () => {
    const initial: FrameLayout = [makeSlot(1), makeSlot(2), makeSlot(3)];
    expect(stackOrderLabels(initial)).toEqual(['slot-1', 'slot-2', 'slot-3', 'frame']);

    const step1 = moveSlotInStack(initial, 3, 'bring-forward');
    expect(step1.moved).toBe(true);
    expect(stackOrderLabels(step1.slots)).toEqual(['slot-1', 'slot-2', 'frame', 'slot-3']);

    const step2 = moveSlotInStack(step1.slots, 1, 'bring-to-front');
    expect(step2.moved).toBe(true);
    expect(stackOrderLabels(step2.slots)).toEqual(['slot-2', 'frame', 'slot-3', 'slot-1']);
    expect(step2.slots.map((slot) => slot.slotIndex)).toEqual([1, 2, 3]);
    expect(step2.slots.map((slot) => slot.zIndex).sort((a, b) => a - b)).toEqual([0, 1, 2]);
    expect(step2.slots.find((slot) => slot.slotIndex === 2)?.layerPlacement).toBe('behind-frame');
    expect(step2.slots.find((slot) => slot.slotIndex === 3)?.layerPlacement).toBe('above-frame');
    expect(step2.slots.find((slot) => slot.slotIndex === 1)?.layerPlacement).toBe('above-frame');
    expect(() => FrameLayoutSchema.parse(step2.slots)).not.toThrow();

    const step3 = moveSlotInStack(step2.slots, 3, 'send-backward');
    expect(step3.moved).toBe(true);
    expect(stackOrderLabels(step3.slots)).toEqual(['slot-2', 'slot-3', 'frame', 'slot-1']);
    expect(step3.slots.find((slot) => slot.slotIndex === 3)?.layerPlacement).toBe('behind-frame');

    const step4 = moveSlotInStack(step3.slots, 1, 'send-to-back');
    expect(step4.moved).toBe(true);
    expect(stackOrderLabels(step4.slots)).toEqual(['slot-1', 'slot-2', 'slot-3', 'frame']);
    expect(step4.slots.every((slot) => slot.layerPlacement === 'behind-frame')).toBe(true);

    const directMove = moveSlotToStackIndex(step4.slots, 2, 3);
    expect(directMove.moved).toBe(true);
    expect(stackOrderLabels(directMove.slots)).toEqual(['slot-1', 'slot-3', 'frame', 'slot-2']);
    expect(moveSlotToStackIndex(directMove.slots, 2, 3).moved).toBe(false);
    expect(moveSlotToStackIndex(directMove.slots, 99, 0).moved).toBe(false);
  });
});

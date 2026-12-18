import type { FrameLayout, FrameSlot, SlotLayerPlacement } from './domain.js';

export const FRAME_ARTWORK_Z_INDEX = 20;

export type FrameLayerItem = { kind: 'slot'; slot: FrameSlot } | { kind: 'frame-artwork' };

export type LayerMoveAction = 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back';

function compareSlots(left: FrameSlot, right: FrameSlot): number {
  return left.zIndex - right.zIndex || left.slotIndex - right.slotIndex;
}

export function normalizeSlotRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) {
    return 0;
  }
  let wrapped = degrees % 360;
  if (wrapped > 180) {
    wrapped -= 360;
  }
  if (wrapped < -180) {
    wrapped += 360;
  }
  const rounded = Math.round(wrapped * 10) / 10;
  return rounded === 0 ? 0 : rounded;
}

export function buildLayerStack(slots: FrameLayout): FrameLayerItem[] {
  const behind = slots
    .filter((slot) => slot.layerPlacement === 'behind-frame')
    .sort(compareSlots)
    .map((slot): FrameLayerItem => ({ kind: 'slot', slot }));
  const above = slots
    .filter((slot) => slot.layerPlacement === 'above-frame')
    .sort(compareSlots)
    .map((slot): FrameLayerItem => ({ kind: 'slot', slot }));
  return [...behind, { kind: 'frame-artwork' }, ...above];
}

export function slotCssZIndex(slot: Pick<FrameSlot, 'zIndex' | 'layerPlacement'>): number {
  return slot.layerPlacement === 'above-frame' ? 30 + slot.zIndex : 1 + slot.zIndex;
}

export function moveSlotToStackIndex(
  slots: FrameLayout,
  slotIndex: number,
  targetBackToFrontIndex: number,
): { slots: FrameLayout; moved: boolean } {
  const stack = buildLayerStack(slots);
  const currentIndex = stack.findIndex(
    (item) => item.kind === 'slot' && item.slot.slotIndex === slotIndex,
  );
  if (currentIndex === -1) {
    return { slots, moved: false };
  }
  const clampedTarget = Math.max(0, Math.min(stack.length - 1, Math.trunc(targetBackToFrontIndex)));
  if (clampedTarget === currentIndex) {
    return { slots, moved: false };
  }

  const nextStack = [...stack];
  const [movedItem] = nextStack.splice(currentIndex, 1);
  if (!movedItem) {
    return { slots, moved: false };
  }
  nextStack.splice(clampedTarget, 0, movedItem);

  const artworkIndex = nextStack.findIndex((item) => item.kind === 'frame-artwork');
  const updates = new Map<number, { zIndex: number; layerPlacement: SlotLayerPlacement }>();
  let nextZIndex = 0;
  for (let index = 0; index < nextStack.length; index += 1) {
    const item = nextStack[index];
    if (item?.kind !== 'slot') {
      continue;
    }
    updates.set(item.slot.slotIndex, {
      zIndex: nextZIndex,
      layerPlacement: index > artworkIndex ? 'above-frame' : 'behind-frame',
    });
    nextZIndex += 1;
  }

  const updatedSlots = slots.map((slot) => {
    const update = updates.get(slot.slotIndex);
    return update ? { ...slot, ...update } : slot;
  });
  return { slots: updatedSlots, moved: true };
}

export function moveSlotInStack(
  slots: FrameLayout,
  slotIndex: number,
  action: LayerMoveAction,
): { slots: FrameLayout; moved: boolean } {
  const stack = buildLayerStack(slots);
  const currentIndex = stack.findIndex(
    (item) => item.kind === 'slot' && item.slot.slotIndex === slotIndex,
  );
  if (currentIndex === -1) {
    return { slots, moved: false };
  }

  let targetIndex = currentIndex;
  switch (action) {
    case 'bring-to-front':
      targetIndex = stack.length - 1;
      break;
    case 'bring-forward':
      targetIndex = Math.min(stack.length - 1, currentIndex + 1);
      break;
    case 'send-backward':
      targetIndex = Math.max(0, currentIndex - 1);
      break;
    case 'send-to-back':
      targetIndex = 0;
      break;
  }

  return moveSlotToStackIndex(slots, slotIndex, targetIndex);
}

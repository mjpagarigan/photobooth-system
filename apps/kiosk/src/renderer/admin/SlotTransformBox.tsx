import { ArrowClockwise, ArrowCounterClockwise, ArrowDown, ArrowUp } from '@grace-booth/ui';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from 'react';

import {
  normalizeSlotRotation,
  slotCssZIndex,
  type FrameSlot,
  type LayerMoveAction,
} from '@grace-booth/shared';

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

type ResizeHandleSpec = {
  id: ResizeHandle;
  sx: -1 | 0 | 1;
  sy: -1 | 0 | 1;
  kind: 'corner' | 'edge';
};

const RESIZE_HANDLES: readonly ResizeHandleSpec[] = [
  { id: 'nw', sx: -1, sy: -1, kind: 'corner' },
  { id: 'n', sx: 0, sy: -1, kind: 'edge' },
  { id: 'ne', sx: 1, sy: -1, kind: 'corner' },
  { id: 'e', sx: 1, sy: 0, kind: 'edge' },
  { id: 'se', sx: 1, sy: 1, kind: 'corner' },
  { id: 's', sx: 0, sy: 1, kind: 'edge' },
  { id: 'sw', sx: -1, sy: 1, kind: 'corner' },
  { id: 'w', sx: -1, sy: 0, kind: 'edge' },
];

type InteractionState =
  | {
      kind: 'move';
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | {
      kind: 'resize';
      pointerId: number;
      spec: ResizeHandleSpec;
      startClientX: number;
      startClientY: number;
      startSlot: FrameSlot;
    }
  | {
      kind: 'rotate';
      pointerId: number;
      centerX: number;
      centerY: number;
      startAngle: number;
      startRotation: number;
    };

export type SlotTransformBoxProps = {
  slot: FrameSlot;
  stageSize: { width: number; height: number };
  selected: boolean;
  canMoveForward: boolean;
  canMoveBackward: boolean;
  onSelect: () => void;
  onUpdate: (patch: Partial<FrameSlot>) => void;
  onLayerAction: (action: LayerMoveAction) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function capturePointer(element: HTMLElement, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // Synthetic pointer events in tests do not register active pointers.
  }
}

function releasePointer(element: HTMLElement, pointerId: number): void {
  try {
    if (element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  } catch {
    // Release throws if capture was never active or already ended.
  }
}

function computeResizedGeometry(
  startSlot: FrameSlot,
  stageSize: { width: number; height: number },
  spec: ResizeHandleSpec,
  dxPx: number,
  dyPx: number,
): Pick<FrameSlot, 'x' | 'y' | 'width' | 'height'> {
  const rad = (startSlot.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const localDx = dxPx * cos + dyPx * sin;
  const localDy = -dxPx * sin + dyPx * cos;

  const startW = startSlot.width * stageSize.width;
  const startH = startSlot.height * stageSize.height;
  const minW = Math.min(stageSize.width, Math.max(4, 0.02 * stageSize.width));
  const minH = Math.min(stageSize.height, Math.max(4, 0.02 * stageSize.height));

  const nextW = clamp(startW + spec.sx * localDx, minW, stageSize.width);
  const nextH = clamp(startH + spec.sy * localDy, minH, stageSize.height);
  const dw = nextW - startW;
  const dh = nextH - startH;

  const localShiftX = (spec.sx * dw) / 2;
  const localShiftY = (spec.sy * dh) / 2;
  const worldShiftX = localShiftX * cos - localShiftY * sin;
  const worldShiftY = localShiftX * sin + localShiftY * cos;

  const startCenterX = (startSlot.x + startSlot.width / 2) * stageSize.width;
  const startCenterY = (startSlot.y + startSlot.height / 2) * stageSize.height;
  const width = nextW / stageSize.width;
  const height = nextH / stageSize.height;
  const x = clamp((startCenterX + worldShiftX) / stageSize.width - width / 2, 0, 1 - width);
  const y = clamp((startCenterY + worldShiftY) / stageSize.height - height / 2, 0, 1 - height);

  return { x, y, width, height };
}

export function SlotTransformBox({
  slot,
  stageSize,
  selected,
  canMoveForward,
  canMoveBackward,
  onSelect,
  onUpdate,
  onLayerAction,
  onKeyDown,
}: SlotTransformBoxProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<InteractionState | null>(null);
  const [activeGesture, setActiveGesture] = useState<InteractionState['kind'] | null>(null);

  const endInteraction = (element: HTMLElement, pointerId: number) => {
    if (interactionRef.current?.pointerId !== pointerId) {
      return;
    }
    interactionRef.current = null;
    setActiveGesture(null);
    releasePointer(element, pointerId);
  };

  const handleMovePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    onSelect();
    interactionRef.current = {
      kind: 'move',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: slot.x,
      startY: slot.y,
      moved: false,
    };
    capturePointer(event.currentTarget, event.pointerId);
  };

  const handleMovePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (active?.kind !== 'move' || active.pointerId !== event.pointerId) {
      return;
    }
    if (stageSize.width <= 0 || stageSize.height <= 0) {
      return;
    }
    const dxPx = event.clientX - active.startClientX;
    const dyPx = event.clientY - active.startClientY;
    if (!active.moved && Math.hypot(dxPx, dyPx) >= 2) {
      active.moved = true;
      setActiveGesture('move');
    }
    if (!active.moved) {
      return;
    }
    const x = clamp(active.startX + dxPx / stageSize.width, 0, 1 - slot.width);
    const y = clamp(active.startY + dyPx / stageSize.height, 0, 1 - slot.height);
    onUpdate({ x, y });
  };

  const handleResizePointerDown = (
    spec: ResizeHandleSpec,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    onSelect();
    interactionRef.current = {
      kind: 'resize',
      pointerId: event.pointerId,
      spec,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startSlot: slot,
    };
    setActiveGesture('resize');
    capturePointer(event.currentTarget, event.pointerId);
  };

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (active?.kind !== 'resize' || active.pointerId !== event.pointerId) {
      return;
    }
    if (stageSize.width <= 0 || stageSize.height <= 0) {
      return;
    }
    const geometry = computeResizedGeometry(
      active.startSlot,
      stageSize,
      active.spec,
      event.clientX - active.startClientX,
      event.clientY - active.startClientY,
    );
    onUpdate(geometry);
  };

  const handleRotatePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    onSelect();
    const rect = boxRef.current?.getBoundingClientRect();
    const centerX = rect ? rect.left + rect.width / 2 : event.clientX;
    const centerY = rect ? rect.top + rect.height / 2 : event.clientY - 40;
    const startAngle = Math.atan2(event.clientY - centerY, event.clientX - centerX);
    interactionRef.current = {
      kind: 'rotate',
      pointerId: event.pointerId,
      centerX,
      centerY,
      startAngle,
      startRotation: slot.rotation,
    };
    setActiveGesture('rotate');
    capturePointer(event.currentTarget, event.pointerId);
  };

  const handleRotatePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = interactionRef.current;
    if (active?.kind !== 'rotate' || active.pointerId !== event.pointerId) {
      return;
    }
    const angle = Math.atan2(event.clientY - active.centerY, event.clientX - active.centerX);
    const deltaDeg = ((angle - active.startAngle) * 180) / Math.PI;
    const raw = active.startRotation + deltaDeg;
    const snapped = event.shiftKey ? Math.round(raw / 15) * 15 : Math.round(raw);
    onUpdate({ rotation: normalizeSlotRotation(snapped) });
  };

  const boxStyle: CSSProperties = {
    height: `${slot.height * stageSize.height}px`,
    left: `${slot.x * stageSize.width}px`,
    top: `${slot.y * stageSize.height}px`,
    transform: `rotate(${slot.rotation}deg)`,
    transformOrigin: 'center center',
    width: `${slot.width * stageSize.width}px`,
    zIndex: selected ? 100 : slotCssZIndex(slot),
  };

  const rotateHandleAbove = slot.y + slot.height > 0.92 && slot.y > 0.14;
  const quickbarInside = slot.y < 0.14 || rotateHandleAbove;
  const counterRotationStyle: CSSProperties = {
    transform: `translateX(-50%) rotate(${-slot.rotation}deg)`,
  };

  return (
    <div
      className={`slot-transform-box${selected ? ' is-selected' : ''}`}
      data-slot-index={slot.slotIndex}
      ref={boxRef}
      style={boxStyle}
    >
      <div
        aria-label={`${slot.name} preview`}
        className="slot-transform-box__surface"
        onClick={onSelect}
        onFocus={onSelect}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect();
          } else {
            onKeyDown(event);
          }
        }}
        onPointerCancel={(event) => endInteraction(event.currentTarget, event.pointerId)}
        onPointerDown={handleMovePointerDown}
        onPointerMove={handleMovePointerMove}
        onPointerUp={(event) => endInteraction(event.currentTarget, event.pointerId)}
        role="button"
        tabIndex={0}
      />

      {selected ? (
        <>
          {RESIZE_HANDLES.map((spec) => (
            <div
              aria-hidden="true"
              className={`slot-handle slot-handle--${spec.kind} slot-handle--${spec.id}`}
              data-handle={spec.id}
              key={spec.id}
              onPointerCancel={(event) => endInteraction(event.currentTarget, event.pointerId)}
              onPointerDown={(event) => handleResizePointerDown(spec, event)}
              onPointerMove={handleResizePointerMove}
              onPointerUp={(event) => endInteraction(event.currentTarget, event.pointerId)}
            />
          ))}

          <div
            className={`slot-rotate-anchor${rotateHandleAbove ? ' slot-rotate-anchor--top' : ''}`}
          >
            <span aria-hidden="true" className="slot-rotate-anchor__stem" />
            <button
              aria-label={`Rotate ${slot.name}`}
              className="slot-rotate-handle"
              data-testid="slot-rotate-handle"
              onPointerCancel={(event) => endInteraction(event.currentTarget, event.pointerId)}
              onPointerDown={handleRotatePointerDown}
              onPointerMove={handleRotatePointerMove}
              onPointerUp={(event) => endInteraction(event.currentTarget, event.pointerId)}
              title="Drag to rotate (hold Shift to snap 15°)"
              type="button"
            >
              <ArrowClockwise aria-hidden="true" size={14} />
            </button>
          </div>

          {activeGesture === 'rotate' ? (
            <div
              aria-hidden="true"
              className="slot-angle-badge"
              style={{ transform: `translate(-50%, -50%) rotate(${-slot.rotation}deg)` }}
            >
              {Math.round(slot.rotation)}°
            </div>
          ) : null}

          {activeGesture === null ? (
            <div
              className={`slot-quickbar${quickbarInside ? ' slot-quickbar--inside' : ''}`}
              onPointerDown={(event) => event.stopPropagation()}
              style={counterRotationStyle}
            >
              <button
                aria-label="Quick bring forward"
                className="slot-quickbar__btn"
                disabled={!canMoveForward}
                onClick={() => onLayerAction('bring-forward')}
                title="Bring forward"
                type="button"
              >
                <ArrowUp aria-hidden="true" size={14} />
              </button>
              <button
                aria-label="Quick send backward"
                className="slot-quickbar__btn"
                disabled={!canMoveBackward}
                onClick={() => onLayerAction('send-backward')}
                title="Send backward"
                type="button"
              >
                <ArrowDown aria-hidden="true" size={14} />
              </button>
              {Math.abs(slot.rotation) > 0.001 ? (
                <button
                  aria-label="Reset rotation"
                  className="slot-quickbar__btn"
                  onClick={() => onUpdate({ rotation: 0 })}
                  title="Reset rotation"
                  type="button"
                >
                  <ArrowCounterClockwise aria-hidden="true" size={14} />
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

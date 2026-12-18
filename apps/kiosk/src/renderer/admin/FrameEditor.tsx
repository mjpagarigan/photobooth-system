import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Crop,
  FilePng,
  FilmStrip,
  FloppyDisk,
  Layers,
  Trash,
} from '@grace-booth/ui';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  FRAME_ARTWORK_Z_INDEX,
  buildLayerStack,
  moveSlotInStack,
  normalizeSlotRotation,
  slotCssZIndex,
  type CropMode,
  type FrameLayout,
  type FrameSlot,
  type FrameSummary,
  type LayerMoveAction,
  type SlotLayerPlacement,
} from '@grace-booth/shared';
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Fieldset,
  FieldsetLegend,
  Input,
  Radio,
  RadioGroup,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
} from '@grace-booth/ui';

import { mockPhotoFor } from '../local-fixtures';
import { fitFrameWithin } from './frame-editor-layout';
import { SlotTransformBox } from './SlotTransformBox';

type FrameEditorProps = {
  activeFrameId?: string | null | undefined;
  busy?: boolean | undefined;
  error?: string | null | undefined;
  frames?: FrameSummary[] | undefined;
  onAddFrame: () => void;
  onDeleteFrame: (frameId: string) => void;
  onMoveFrame: (frameId: string, direction: 'up' | 'down') => void;
  onActivateFrame?: (frameId: string) => void;
  onSave: (frameId: string, name: string, slots: FrameLayout, expectedRevision: number) => void;
  status?: string | null | undefined;
};

type StageSize = {
  height: number;
  width: number;
};

type SlotDraft = {
  frameKey: string;
  slots: FrameLayout;
};

const ROTATION_PRESETS = [-90, 0, 90] as const;

function constrainSlot(slot: FrameSlot): FrameSlot {
  const width = Math.max(0.001, Math.min(1, slot.width));
  const height = Math.max(0.001, Math.min(1, slot.height));
  const x = Math.max(0, Math.min(1 - width, slot.x));
  const y = Math.max(0, Math.min(1 - height, slot.y));
  const rotation = normalizeSlotRotation(slot.rotation);
  return { ...slot, x, y, width, height, rotation };
}

function percent(value: number): string {
  return (value * 100).toFixed(1);
}

function parsePercent(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed / 100 : fallback;
}

function parseRotation(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? normalizeSlotRotation(parsed) : fallback;
}

function layerMoveStatusMessage(
  slotName: string,
  action: LayerMoveAction,
  previousPlacement: SlotLayerPlacement,
  nextPlacement: SlotLayerPlacement,
  moved: boolean,
): string {
  if (!moved) {
    return action === 'bring-forward' || action === 'bring-to-front'
      ? `${slotName} is already at the front.`
      : `${slotName} is already at the back.`;
  }
  if (previousPlacement !== nextPlacement) {
    return nextPlacement === 'above-frame'
      ? `${slotName} moved above frame artwork.`
      : `${slotName} moved behind frame artwork.`;
  }
  switch (action) {
    case 'bring-forward':
      return `${slotName} moved forward.`;
    case 'send-backward':
      return `${slotName} moved backward.`;
    case 'bring-to-front':
      return `${slotName} moved to the front.`;
    case 'send-to-back':
      return `${slotName} sent to the back.`;
  }
}

export function FrameEditor({
  activeFrameId = null,
  busy = false,
  error,
  frames = [],
  onAddFrame,
  onDeleteFrame,
  onMoveFrame,
  onActivateFrame = () => undefined,
  onSave,
  status,
}: FrameEditorProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [pendingSlotReduction, setPendingSlotReduction] = useState<number | null>(null);
  const deleteOpenerRef = useRef<HTMLElement | null>(null);
  const libraryRef = useRef<HTMLElement | null>(null);
  const didInitialScrollRef = useRef(false);
  // Name edits are scoped to the frame they started on so switching frames never leaks a draft.
  const [nameDraft, setNameDraft] = useState<{ frameId: string; value: string } | null>(null);
  const [failedFrame, setFailedFrame] = useState<string | null>(null);
  const [layerStatus, setLayerStatus] = useState<string | null>(null);

  const selectedFrame = useMemo(
    () =>
      frames.find((frame) => frame.id === selectedId) ??
      (activeFrameId ? frames.find((frame) => frame.id === activeFrameId) : undefined) ??
      frames.find((frame) => frame.active) ??
      frames[0] ??
      null,
    [activeFrameId, frames, selectedId],
  );

  useEffect(() => {
    if (didInitialScrollRef.current || !selectedFrame) return;
    const container = libraryRef.current;
    const items = container?.querySelectorAll<HTMLElement>('[data-frame-id]');
    const target = items
      ? Array.from(items).find((node) => node.dataset.frameId === selectedFrame.id)
      : undefined;
    if (target && typeof target.scrollIntoView === 'function') {
      didInitialScrollRef.current = true;
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  }, [selectedFrame]);

  const selectFrame = (frameId: string) => {
    setSelectedId(frameId);
    setDeleteTargetId(null);
    setPendingSlotReduction(null);
    setLayerStatus(null);
  };

  const stageContainerRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<StageSize>({ width: 540, height: 720 });
  const [draft, setDraft] = useState<SlotDraft | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(1);

  const frameKey = selectedFrame ? `${selectedFrame.id}:${selectedFrame.revision}` : '';
  const previewFailed = failedFrame === frameKey;
  const currentSlots = useMemo<FrameLayout>(
    () => (draft?.frameKey === frameKey ? draft.slots : (selectedFrame?.slots ?? [])),
    [draft, frameKey, selectedFrame],
  );
  const nameValue =
    selectedFrame && nameDraft?.frameId === selectedFrame.id
      ? nameDraft.value
      : (selectedFrame?.name ?? '');

  useLayoutEffect(() => {
    const element = stageContainerRef.current;
    if (!element) {
      return;
    }

    const update = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize(
          fitFrameWithin(
            rect.width,
            rect.height,
            selectedFrame?.width ?? 1,
            selectedFrame?.height ?? 1,
          ),
        );
      }
    };

    update();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [selectedFrame?.height, selectedFrame?.width, selectedFrame?.id]);

  const selectedSlot = useMemo(
    () => currentSlots.find((slot) => slot.slotIndex === selectedIndex) ?? currentSlots[0],
    [selectedIndex, currentSlots],
  );

  const layerStack = useMemo(() => buildLayerStack(currentSlots), [currentSlots]);
  const layerDisplayOrder = useMemo(() => [...layerStack].reverse(), [layerStack]);
  const slotStackPosition = useMemo(() => {
    const map = new Map<number, number>();
    layerStack.forEach((item, index) => {
      if (item.kind === 'slot') {
        map.set(item.slot.slotIndex, index);
      }
    });
    return map;
  }, [layerStack]);

  const selectedStackIndex = selectedSlot
    ? (slotStackPosition.get(selectedSlot.slotIndex) ?? 0)
    : 0;

  const updateSlot = (slotIndex: number, update: Partial<FrameSlot>) => {
    if (!selectedFrame) return;
    const nextSlots = currentSlots.map((slot) =>
      slot.slotIndex === slotIndex ? constrainSlot({ ...slot, ...update }) : slot,
    );
    setDraft({ frameKey, slots: nextSlots });
  };

  const updateSelectedPercent = (field: 'x' | 'y' | 'width' | 'height', value: string) => {
    if (!selectedSlot) {
      return;
    }
    updateSlot(selectedSlot.slotIndex, {
      [field]: parsePercent(value, selectedSlot[field]),
    });
  };

  const setCropMode = (cropMode: CropMode) => {
    if (selectedSlot) {
      updateSlot(selectedSlot.slotIndex, { cropMode });
    }
  };

  const applySlotCount = (nextCount: number) => {
    if (!selectedFrame) return;
    const generated = starterSlots(nextCount, selectedFrame.width, selectedFrame.height);
    const next =
      nextCount > currentSlots.length
        ? [...currentSlots, ...generated.slice(currentSlots.length)]
        : currentSlots.filter((slot) => slot.slotIndex <= nextCount);
    setDraft({ frameKey, slots: next });
    setSelectedIndex(Math.min(selectedIndex, nextCount));
  };

  const changeSlotCount = (nextCount: number) => {
    if (!selectedFrame || nextCount === currentSlots.length || nextCount < 1 || nextCount > 10)
      return;
    if (nextCount < currentSlots.length) {
      setPendingSlotReduction(nextCount);
      return;
    }
    applySlotCount(nextCount);
  };

  const applyLayerAction = (slotIndex: number, action: LayerMoveAction) => {
    const targetSlot = currentSlots.find((slot) => slot.slotIndex === slotIndex);
    if (!targetSlot) {
      return;
    }
    const result = moveSlotInStack(currentSlots, slotIndex, action);
    const updatedSlot = result.slots.find((slot) => slot.slotIndex === slotIndex) ?? targetSlot;
    if (result.moved) {
      setDraft({ frameKey, slots: result.slots });
    }
    setSelectedIndex(slotIndex);
    setLayerStatus(
      layerMoveStatusMessage(
        targetSlot.name,
        action,
        targetSlot.layerPlacement,
        updatedSlot.layerPlacement,
        result.moved,
      ),
    );
  };

  const resetSelected = () => {
    const persisted = selectedFrame?.slots.find((slot) => slot.slotIndex === selectedIndex);
    if (persisted) {
      updateSlot(selectedIndex, persisted);
    }
  };

  const nudgeSelected = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!selectedSlot) {
      return;
    }
    if (event.key === '[' || event.key === '{' || event.key === ']' || event.key === '}') {
      event.preventDefault();
      const direction = event.key === '[' || event.key === '{' ? -1 : 1;
      const step = event.shiftKey ? 15 : 1;
      updateSlot(selectedSlot.slotIndex, {
        rotation: normalizeSlotRotation(selectedSlot.rotation + direction * step),
      });
      return;
    }
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = directions[event.key];
    if (!direction) {
      return;
    }
    event.preventDefault();
    const step = event.shiftKey ? 0.02 : 0.005;
    updateSlot(selectedSlot.slotIndex, {
      x: selectedSlot.x + direction[0] * step,
      y: selectedSlot.y + direction[1] * step,
    });
  };

  const handleSave = () => {
    if (!selectedFrame) return;
    onSave(
      selectedFrame.id,
      nameValue.trim() || selectedFrame.name,
      currentSlots,
      selectedFrame.revision,
    );
  };

  const deleteTarget = frames.find((frame) => frame.id === deleteTargetId) ?? null;

  return (
    <div className="frame-editor" data-testid="frame-editor">
      <header className="admin-page-header">
        <div>
          <h1 data-screen-heading tabIndex={-1}>
            Frame editor
          </h1>
          <p>Drag, resize, rotate, or reorder photo slots around the frame artwork.</p>
        </div>
        <Toolbar aria-label="Frame editor actions" className="admin-page-header__actions">
          <ToolbarGroup>
            <ToolbarButton
              render={
                <Button
                  data-testid="frame-add"
                  disabled={busy}
                  icon={<FilePng aria-hidden="true" weight="bold" />}
                  onClick={onAddFrame}
                  type="button"
                  variant="secondary"
                />
              }
            >
              Add frame
            </ToolbarButton>
          </ToolbarGroup>
          <ToolbarSeparator />
          <ToolbarGroup>
            <ToolbarButton
              render={
                <Button
                  disabled={!selectedFrame || busy || previewFailed}
                  icon={<FloppyDisk aria-hidden="true" weight="bold" />}
                  loading={busy}
                  onClick={handleSave}
                  type="button"
                />
              }
            >
              Save configuration
            </ToolbarButton>
          </ToolbarGroup>
        </Toolbar>
      </header>
      {status ? (
        <p className="form-success" role="status">
          {status}
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="frame-editor__workspace frame-editor__workspace--library">
        <aside
          className="frame-library"
          aria-label="Frame library"
          data-testid="frame-library"
          ref={libraryRef}
        >
          <div className="frame-library__section">
            <div className="frame-library__header">
              <h2>Frame library</h2>
              <span>{frames.length}</span>
            </div>
            <div className="frame-library__list">
              {frames.map((item, index) => (
                <div
                  className={`frame-library__item${selectedFrame?.id === item.id ? ' is-selected' : ''}`}
                  data-frame-id={item.id}
                  key={item.id}
                >
                  <button
                    className="frame-library__select"
                    aria-pressed={selectedFrame?.id === item.id}
                    onClick={() => selectFrame(item.id)}
                    type="button"
                    data-testid={`frame-item-${index + 1}`}
                    title={item.name}
                  >
                    <FilmStrip aria-hidden="true" weight="bold" />
                    <span className="frame-library__name">{item.name}</span>
                    <span className="frame-library__meta">
                      {item.slots.length === 1 ? '1 slot' : `${item.slots.length} slots`} · rev{' '}
                      {item.revision}
                    </span>
                    {item.active ? (
                      <span className="status-badge status-badge--success">Active</span>
                    ) : null}
                  </button>
                  <span className="frame-library__controls">
                    <Button
                      aria-label={`Move ${item.name} up`}
                      disabled={busy || index === 0}
                      onClick={() => onMoveFrame(item.id, 'up')}
                      size="icon"
                      title={`Move ${item.name} up`}
                      type="button"
                      variant="ghost"
                    >
                      <ArrowUp aria-hidden="true" weight="bold" />
                    </Button>
                    <Button
                      aria-label={`Move ${item.name} down`}
                      disabled={busy || index === frames.length - 1}
                      onClick={() => onMoveFrame(item.id, 'down')}
                      size="icon"
                      title={`Move ${item.name} down`}
                      type="button"
                      variant="ghost"
                    >
                      <ArrowDown aria-hidden="true" weight="bold" />
                    </Button>
                    <Button
                      aria-label={`Delete ${item.name}`}
                      className="frame-library__delete"
                      disabled={busy}
                      onClick={(event) => {
                        deleteOpenerRef.current = event.currentTarget;
                        setDeleteTargetId(item.id);
                      }}
                      size="icon"
                      title={`Delete ${item.name}`}
                      type="button"
                      variant="ghost"
                    >
                      <Trash aria-hidden="true" weight="bold" />
                    </Button>
                  </span>
                </div>
              ))}
            </div>
          </div>

          {selectedFrame ? (
            <section className="frame-layers" aria-label="Frame layers" data-testid="frame-layers">
              <div className="frame-layers__header">
                <span className="frame-layers__title">
                  <Layers aria-hidden="true" size={14} />
                  <h3>Layers</h3>
                </span>
                <span>{layerStack.length}</span>
              </div>
              <div className="frame-layers__list">
                {layerDisplayOrder.map((item) => {
                  if (item.kind === 'frame-artwork') {
                    return (
                      <div
                        className="frame-layers__item frame-layers__item--artwork"
                        key="frame-artwork"
                      >
                        <FilePng aria-hidden="true" size={14} />
                        <span className="frame-layers__name">Frame artwork</span>
                        <span className="frame-layers__badge">PNG</span>
                      </div>
                    );
                  }
                  const { slot } = item;
                  const isSelected = slot.slotIndex === selectedSlot?.slotIndex;
                  const position = slotStackPosition.get(slot.slotIndex) ?? 0;
                  const canMoveForward = position < layerStack.length - 1;
                  const canMoveBackward = position > 0;
                  return (
                    <div
                      className={`frame-layers__item${isSelected ? ' is-selected' : ''}`}
                      key={`slot-${slot.slotIndex}`}
                    >
                      <button
                        aria-pressed={isSelected}
                        className="frame-layers__select"
                        onClick={() => setSelectedIndex(slot.slotIndex)}
                        type="button"
                      >
                        <FilmStrip aria-hidden="true" size={14} />
                        <span className="frame-layers__name">{slot.name}</span>
                        {Math.abs(slot.rotation) > 0.001 ? (
                          <span className="frame-layers__angle">{Math.round(slot.rotation)}°</span>
                        ) : null}
                      </button>
                      <span className="frame-layers__actions">
                        <button
                          aria-label={`Move ${slot.name} forward`}
                          className="frame-layers__nudge"
                          disabled={!canMoveForward}
                          onClick={() => applyLayerAction(slot.slotIndex, 'bring-forward')}
                          title={`Move ${slot.name} forward`}
                          type="button"
                        >
                          <ArrowUp aria-hidden="true" size={13} />
                        </button>
                        <button
                          aria-label={`Move ${slot.name} backward`}
                          className="frame-layers__nudge"
                          disabled={!canMoveBackward}
                          onClick={() => applyLayerAction(slot.slotIndex, 'send-backward')}
                          title={`Move ${slot.name} backward`}
                          type="button"
                        >
                          <ArrowDown aria-hidden="true" size={13} />
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <p className="frame-library__hint">
            Add transparent PNG frames in any aspect ratio. Archived frames disappear from new
            sessions.
          </p>
        </aside>

        {selectedFrame ? (
          <>
            <section className="frame-stage-wrapper" aria-label="Visual frame layout preview">
              <div className="frame-stage-card" ref={stageContainerRef}>
                <div
                  className="frame-stage"
                  style={{
                    aspectRatio: `${selectedFrame.width} / ${selectedFrame.height}`,
                    width: `${stageSize.width}px`,
                    height: `${stageSize.height}px`,
                  }}
                >
                  <div className="frame-stage__clip">
                    {currentSlots.map((slot) => {
                      const selected = slot.slotIndex === selectedSlot?.slotIndex;
                      return (
                        <div
                          aria-hidden="true"
                          className={`frame-slot${selected ? ' is-selected' : ''}`}
                          key={slot.slotIndex}
                          style={{
                            height: `${slot.height * stageSize.height}px`,
                            left: `${slot.x * stageSize.width}px`,
                            top: `${slot.y * stageSize.height}px`,
                            transform: `rotate(${slot.rotation}deg)`,
                            transformOrigin: 'center center',
                            width: `${slot.width * stageSize.width}px`,
                            zIndex: slotCssZIndex(slot),
                          }}
                        >
                          <div
                            className="frame-slot__inner"
                            style={{ backgroundImage: `url(${mockPhotoFor(slot.slotIndex)})` }}
                          >
                            <span className="frame-slot__label">
                              <FilmStrip aria-hidden="true" weight="bold" />
                              <span>Slot {slot.slotIndex}</span>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                    {!previewFailed && (
                      <img
                        key={frameKey}
                        onError={() => setFailedFrame(frameKey)}
                        className="frame-stage__overlay"
                        src={selectedFrame.mediaUrl}
                        alt="Current transparent frame overlay"
                        draggable="false"
                        style={{ zIndex: FRAME_ARTWORK_Z_INDEX }}
                      />
                    )}
                  </div>
                  <div className="frame-stage__chrome">
                    {currentSlots.map((slot) => {
                      const position = slotStackPosition.get(slot.slotIndex) ?? 0;
                      return (
                        <SlotTransformBox
                          canMoveBackward={position > 0}
                          canMoveForward={position < layerStack.length - 1}
                          key={slot.slotIndex}
                          onKeyDown={nudgeSelected}
                          onLayerAction={(action) => applyLayerAction(slot.slotIndex, action)}
                          onSelect={() => setSelectedIndex(slot.slotIndex)}
                          onUpdate={(patch) => updateSlot(slot.slotIndex, patch)}
                          selected={slot.slotIndex === selectedSlot?.slotIndex}
                          slot={slot}
                          stageSize={stageSize}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
              {previewFailed && (
                <div className="media-retry frame-retry">
                  <span role="alert">Couldn’t load the frame artwork.</span>
                  <Button type="button" onClick={() => setFailedFrame(null)}>
                    Retry preview
                  </Button>
                </div>
              )}
            </section>
            <aside className="slot-inspector" aria-label="Selected photo slot settings">
              <div className="frame-properties">
                <Field className="slot-inspector__group" name="frame-name">
                  <FieldLabel>Frame name</FieldLabel>
                  <Input
                    maxLength={120}
                    onChange={(event) =>
                      setNameDraft({ frameId: selectedFrame.id, value: event.target.value })
                    }
                    type="text"
                    value={nameValue}
                  />
                  <FieldDescription>Shown to operators and guests during review.</FieldDescription>
                </Field>
                <Field className="slot-inspector__group" name="shot-count">
                  <FieldLabel>Shots / slots</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    max="10"
                    value={currentSlots.length}
                    onChange={(event) => changeSlotCount(Number(event.target.value))}
                  />
                  <FieldDescription>
                    Controls how many photos future sessions capture.
                  </FieldDescription>
                </Field>
                <Button
                  disabled={busy || previewFailed || selectedFrame.active}
                  onClick={() => onActivateFrame(selectedFrame.id)}
                  type="button"
                  variant="secondary"
                >
                  {selectedFrame.active ? 'Active for new sessions' : 'Use for new sessions'}
                </Button>
              </div>
              <div className="frame-properties">
                <div className="slot-inspector__heading">
                  <span>Selected slot</span>
                  <h2>{selectedSlot?.name ?? 'Photo slot'}</h2>
                </div>
                <Tabs
                  className="slot-tabs"
                  onValueChange={(value) => setSelectedIndex(Number(value))}
                  value={String(selectedSlot?.slotIndex ?? selectedIndex)}
                >
                  <TabsList activateOnFocus aria-label="Photo slots" size="lg" variant="segmented">
                    {currentSlots.map((slot) => (
                      <TabsTab key={slot.slotIndex} value={String(slot.slotIndex)}>
                        Slot {slot.slotIndex}
                      </TabsTab>
                    ))}
                  </TabsList>
                  {selectedSlot ? (
                    <TabsPanel value={String(selectedSlot.slotIndex)}>
                      <Fieldset className="slot-inspector__group slot-layer-fieldset">
                        <FieldsetLegend>Layer order</FieldsetLegend>
                        <p className="field-description">
                          {selectedSlot.layerPlacement === 'above-frame'
                            ? 'Above frame artwork'
                            : 'Behind frame artwork'}{' '}
                          · Layer {selectedStackIndex + 1} of {layerStack.length}
                        </p>
                        <div className="slot-layer-actions">
                          <Button
                            icon={<ArrowUp aria-hidden="true" size={15} />}
                            onClick={() =>
                              applyLayerAction(selectedSlot.slotIndex, 'bring-forward')
                            }
                            type="button"
                            variant="secondary"
                          >
                            Bring forward
                          </Button>
                          <Button
                            icon={<ArrowDown aria-hidden="true" size={15} />}
                            onClick={() =>
                              applyLayerAction(selectedSlot.slotIndex, 'send-backward')
                            }
                            type="button"
                            variant="secondary"
                          >
                            Send backward
                          </Button>
                          <Button
                            icon={<ArrowUpToLine aria-hidden="true" size={15} />}
                            onClick={() =>
                              applyLayerAction(selectedSlot.slotIndex, 'bring-to-front')
                            }
                            type="button"
                            variant="secondary"
                          >
                            Bring to front
                          </Button>
                          <Button
                            icon={<ArrowDownToLine aria-hidden="true" size={15} />}
                            onClick={() => applyLayerAction(selectedSlot.slotIndex, 'send-to-back')}
                            type="button"
                            variant="secondary"
                          >
                            Send to back
                          </Button>
                        </div>
                        {layerStatus ? (
                          <p className="field-description" role="status">
                            {layerStatus}
                          </p>
                        ) : null}
                      </Fieldset>
                      <Fieldset className="slot-inspector__group">
                        <FieldsetLegend>Position &amp; scale (%)</FieldsetLegend>
                        <div className="coordinate-grid">
                          {(['x', 'y', 'width', 'height'] as const).map((field) => (
                            <Field key={field} name={`${field}-percent`}>
                              <FieldLabel>
                                {field === 'x'
                                  ? 'X'
                                  : field === 'y'
                                    ? 'Y'
                                    : field === 'width'
                                      ? 'Width'
                                      : 'Height'}{' '}
                                (%)
                              </FieldLabel>
                              <Input
                                aria-label={`${field} percent`}
                                max="100"
                                min="0"
                                onChange={(event) =>
                                  updateSelectedPercent(field, event.target.value)
                                }
                                step="0.1"
                                type="number"
                                value={percent(selectedSlot[field])}
                              />
                            </Field>
                          ))}
                        </div>
                        <div className="slot-rotation-control">
                          <Field name="rotation-degrees">
                            <FieldLabel>Rotation (°)</FieldLabel>
                            <div className="slot-rotation-row">
                              <Input
                                aria-label="rotation degrees"
                                max="180"
                                min="-180"
                                onChange={(event) =>
                                  updateSlot(selectedSlot.slotIndex, {
                                    rotation: parseRotation(
                                      event.target.value,
                                      selectedSlot.rotation,
                                    ),
                                  })
                                }
                                step="1"
                                type="number"
                                value={selectedSlot.rotation}
                              />
                              <div className="slot-rotation-presets">
                                {ROTATION_PRESETS.map((angle) => {
                                  const label = angle > 0 ? `+${angle}°` : `${angle}°`;
                                  const active = Math.abs(selectedSlot.rotation - angle) < 0.001;
                                  return (
                                    <Button
                                      aria-pressed={active}
                                      className={`slot-rotation-preset${active ? ' is-active' : ''}`}
                                      key={angle}
                                      onClick={() =>
                                        updateSlot(selectedSlot.slotIndex, { rotation: angle })
                                      }
                                      type="button"
                                      variant="secondary"
                                    >
                                      {label}
                                    </Button>
                                  );
                                })}
                              </div>
                            </div>
                          </Field>
                          <input
                            aria-label="Rotation angle"
                            className="slot-rotation-slider"
                            max={180}
                            min={-180}
                            onChange={(event) =>
                              updateSlot(selectedSlot.slotIndex, {
                                rotation: parseRotation(event.target.value, selectedSlot.rotation),
                              })
                            }
                            step={1}
                            type="range"
                            value={selectedSlot.rotation}
                          />
                        </div>
                        <p className="field-description">
                          Drag handles on canvas to resize or rotate. Arrow keys nudge, [ ] rotate.
                        </p>
                      </Fieldset>
                      <Fieldset className="slot-inspector__group">
                        <FieldsetLegend>
                          <Crop aria-hidden="true" weight="bold" /> Crop behavior
                        </FieldsetLegend>
                        <RadioGroup
                          aria-label="Crop behavior"
                          onValueChange={(value) => setCropMode(value as CropMode)}
                          value={selectedSlot.cropMode}
                        >
                          <label
                            className={`crop-option${selectedSlot.cropMode === 'crop-to-fill' ? ' is-selected' : ''}`}
                          >
                            <Radio value="crop-to-fill" />
                            <span>
                              <strong>Crop to fill</strong>
                              <small>Fill entire slot bounds and crop outer margins.</small>
                            </span>
                          </label>
                          <label
                            className={`crop-option${selectedSlot.cropMode === 'fit' ? ' is-selected' : ''}`}
                          >
                            <Radio value="fit" />
                            <span>
                              <strong>Fit</strong>
                              <small>Preserve complete uncropped frame inside bounds.</small>
                            </span>
                          </label>
                        </RadioGroup>
                      </Fieldset>
                      <Button
                        icon={<ArrowCounterClockwise aria-hidden="true" weight="bold" />}
                        onClick={resetSelected}
                        variant="secondary"
                        wide
                      >
                        Reset slot
                      </Button>
                    </TabsPanel>
                  ) : null}
                </Tabs>
              </div>
            </aside>
          </>
        ) : (
          <section className="frame-stage-wrapper" aria-label="No frame selected">
            <div className="frame-stage-card">
              <p className="frame-library__empty">
                Add a frame to begin configuring the photo library.
              </p>
            </div>
          </section>
        )}
      </div>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setDeleteTargetId(null);
        }}
        open={Boolean(deleteTarget)}
      >
        <AlertDialogPopup finalFocus={() => deleteOpenerRef.current}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name ?? 'this frame'}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the frame from the review library. Frames already used by saved sessions
              remain protected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (deleteTarget) onDeleteFrame(deleteTarget.id);
                  }}
                  type="button"
                  variant="destructive"
                />
              }
            >
              Delete frame
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) setPendingSlotReduction(null);
        }}
        open={pendingSlotReduction !== null}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove extra photo slots?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingSlotReduction !== null
                ? `Reduce this frame to ${pendingSlotReduction} ${pendingSlotReduction === 1 ? 'shot' : 'shots'}? ${
                    currentSlots.length - pendingSlotReduction === 1
                      ? `Slot ${currentSlots.length} will`
                      : `Slots ${pendingSlotReduction + 1}–${currentSlots.length} will`
                  } be removed when you save.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="ghost" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (pendingSlotReduction !== null) {
                      applySlotCount(pendingSlotReduction);
                    }
                    setPendingSlotReduction(null);
                  }}
                  type="button"
                  variant="destructive"
                />
              }
            >
              Remove slots
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

function starterSlots(count: number, width: number, height: number): FrameLayout {
  const inset = 0.04;
  const gutter = 0.025;
  const aspect = width / height;
  const columns = Math.min(count, Math.max(1, Math.ceil(Math.sqrt(count * aspect))));
  const rows = Math.ceil(count / columns);
  const slotWidth = (1 - inset * 2 - gutter * (columns - 1)) / columns;
  const slotHeight = (1 - inset * 2 - gutter * (rows - 1)) / rows;
  return Array.from({ length: count }, (_, index) => ({
    slotIndex: index + 1,
    zIndex: index,
    name: `Photo ${index + 1}`,
    x: inset + (index % columns) * (slotWidth + gutter),
    y: inset + Math.floor(index / columns) * (slotHeight + gutter),
    width: slotWidth,
    height: slotHeight,
    rotation: 0,
    layerPlacement: 'behind-frame' as const,
    cropMode: 'crop-to-fill' as const,
  }));
}

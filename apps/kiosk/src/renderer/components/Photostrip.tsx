import type { CSSProperties } from 'react';

import {
  FRAME_ARTWORK_Z_INDEX,
  slotCssZIndex,
  type FrameSlot,
  type FrameSummary,
} from '@grace-booth/shared';

import { RetryImage } from './DeliveryImage';
import { PhotoSlot } from './PhotoSlot';

export type PhotostripFrame = Pick<FrameSummary, 'height' | 'mediaUrl' | 'slots' | 'width'>;

type PhotostripProps =
  | {
      captureUrls: readonly string[];
      frame: PhotostripFrame;
      label: string;
      variant: 'preview';
    }
  | {
      collageUrl: string;
      label: string;
      variant: 'collage';
    };

function slotStyle(slot: FrameSlot): CSSProperties {
  const style: CSSProperties = {
    height: `${slot.height * 100}%`,
    left: `${slot.x * 100}%`,
    top: `${slot.y * 100}%`,
    width: `${slot.width * 100}%`,
    zIndex: slotCssZIndex(slot),
  };
  if (Math.abs(slot.rotation) > 0.001) {
    style.transform = `rotate(${slot.rotation}deg)`;
    style.transformOrigin = 'center center';
  }
  return style;
}

export function Photostrip(props: PhotostripProps) {
  if (props.variant === 'collage') {
    return (
      <div className="photostrip photostrip--collage" data-media-fit="intrinsic">
        <RetryImage
          className="photostrip__collage"
          src={props.collageUrl}
          alt={props.label}
          draggable="false"
        />
      </div>
    );
  }

  const slots = [...props.frame.slots].sort(
    (left, right) => slotCssZIndex(left) - slotCssZIndex(right),
  );
  const aspect = props.frame.width / props.frame.height;
  const previewStyle = {
    '--frame-preview-aspect': aspect,
    aspectRatio: `${props.frame.width} / ${props.frame.height}`,
  } as CSSProperties;

  return (
    <div
      className="photostrip photostrip--preview"
      style={previewStyle}
      role="group"
      aria-label={props.label}
    >
      {slots.map((slot) => (
        <PhotoSlot
          className="photostrip__slot"
          cropMode={slot.cropMode}
          framed={false}
          index={slot.slotIndex}
          key={slot.slotIndex}
          label={`Captured photo ${slot.slotIndex}`}
          src={props.captureUrls[slot.slotIndex - 1]}
          style={slotStyle(slot)}
        />
      ))}
      <img
        className="photostrip__artwork"
        src={props.frame.mediaUrl}
        alt=""
        aria-hidden="true"
        draggable="false"
        style={{ zIndex: FRAME_ARTWORK_Z_INDEX }}
      />
    </div>
  );
}

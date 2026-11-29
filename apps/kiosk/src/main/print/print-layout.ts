import { PAPER_4R_HUNDREDTHS, type PaperCandidate, type PaperMargins } from '@grace-booth/shared';

/** Used when a driver reports no usable resolution. Dye-sub photo printers are 300 DPI. */
export const FALLBACK_PRINT_DPI = 300;
/** Above this the bitmap only grows the spool file; no photo printer resolves finer at 4R. */
export const MAX_PRINT_DPI = 600;
/** Reference DPI used to define borderless overscan calibration profiles (1800 × 1200 px). */
export const BORDERLESS_REF_DPI = 300;

export type BorderlessProfile = {
  /** Reference padding in 300-DPI pixels on a 1800 × 1200 landscape 4R canvas. */
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  /** Smoothstep feather width in 300-DPI pixels inside the placed photo's left/right edges. */
  featherX: number;
  /** Smoothstep feather width in 300-DPI pixels inside the placed photo's top/bottom edges. */
  featherY: number;
  /** Gaussian blur radius (300-DPI pixels) for the seamless edge-matched bleed field. */
  bleedBlurRadius: number;
};

/**
 * Approved HP Smart Tank 580-590 (1F3Y2A) borderless 4R overscan calibration:
 * scaled frame 1733 × 1091 with pad L=54, R=13, T=47, B=62 on 1800 × 1200 produces even ~2.7 mm
 * outer-frame margins on all four physical edges with zero white borders and zero clipping.
 */
export const HP_SMART_TANK_580_BORDERLESS_PROFILE: BorderlessProfile = Object.freeze({
  padLeft: 54,
  padRight: 13,
  padTop: 47,
  padBottom: 62,
  featherX: 4,
  featherY: 9,
  bleedBlurRadius: 14,
});

/**
 * Default symmetric overscan guard for other borderless 4R printers (~2.5–3 mm margin with
 * edge-matched background bleed and zero white outer borders).
 */
export const DEFAULT_BORDERLESS_PROFILE: BorderlessProfile = Object.freeze({
  padLeft: 42,
  padRight: 42,
  padTop: 36,
  padBottom: 36,
  featherX: 4,
  featherY: 9,
  bleedBlurRadius: 14,
});

export function borderlessProfileForPrinter(printerName: string): BorderlessProfile {
  if (/smart\s*tank\s*5[89]\d/i.test(printerName)) {
    return HP_SMART_TANK_580_BORDERLESS_PROFILE;
  }
  return DEFAULT_BORDERLESS_PROFILE;
}

export function is4rPaper(
  paper: Pick<PaperCandidate, 'widthHundredths' | 'heightHundredths'>,
): boolean {
  const short = Math.min(paper.widthHundredths, paper.heightHundredths);
  const long = Math.max(paper.widthHundredths, paper.heightHundredths);
  // Drivers round 4×6 in to 400×600 hundredths; allow ±2 for metric-defined sizes.
  return (
    Math.abs(short - PAPER_4R_HUNDREDTHS.shortEdge) <= 2 &&
    Math.abs(long - PAPER_4R_HUNDREDTHS.longEdge) <= 2
  );
}

/**
 * Picks the driver's 4×6 paper. Drivers name the same size differently, so the match is by
 * physical size; a bordered variant is preferred over one labelled borderless.
 */
export function choose4rPaper(candidates: readonly PaperCandidate[]): PaperCandidate | null {
  const fourR = candidates.filter(is4rPaper);
  return fourR.find((paper) => !/borderless/i.test(paper.name)) ?? fourR[0] ?? null;
}

export function printDpi(reported: number | null): number {
  if (reported === null || !Number.isFinite(reported) || reported < 150) return FALLBACK_PRINT_DPI;
  return Math.min(Math.round(reported), MAX_PRINT_DPI);
}

export type PrintPlacement = {
  /** Full landscape page in pixels. */
  pageWidth: number;
  pageHeight: number;
  /** Where the photo goes on that page, in pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * Borderless 4R overscan-compensated placement. The photo sits inside the overscan-safe region
 * while the surrounding padding is filled with a seamless edge-matched background bleed.
 */
export function placeOn4rBorderless(dpi: number, profile: BorderlessProfile): PrintPlacement {
  const pageWidth = Math.round((PAPER_4R_HUNDREDTHS.longEdge / 100) * dpi);
  const pageHeight = Math.round((PAPER_4R_HUNDREDTHS.shortEdge / 100) * dpi);
  const scale = dpi / BORDERLESS_REF_DPI;
  const left = Math.round(profile.padLeft * scale);
  const right = Math.round(profile.padRight * scale);
  const top = Math.round(profile.padTop * scale);
  const bottom = Math.round(profile.padBottom * scale);
  const width = Math.max(1, pageWidth - left - right);
  const height = Math.max(1, pageHeight - top - bottom);
  return { pageWidth, pageHeight, left, top, width, height };
}

/**
 * Decision A (bordered fallback): the whole photo fits inside the printable area, centered, never
 * cropped.
 *
 * Margins arrive in portrait paper coordinates. On a landscape page the portrait top/bottom
 * become the left/right edges and vice versa. Each axis uses its larger margin on both sides so
 * an asymmetric driver margin never shows as a lopsided border.
 */
export function placeOn4rLandscape(
  photo: { width: number; height: number },
  margins: PaperMargins | null,
  dpi: number,
): PrintPlacement {
  const pageWidth = Math.round((PAPER_4R_HUNDREDTHS.longEdge / 100) * dpi);
  const pageHeight = Math.round((PAPER_4R_HUNDREDTHS.shortEdge / 100) * dpi);
  const insetX = Math.ceil((Math.max(margins?.top ?? 0, margins?.bottom ?? 0) / 100) * dpi);
  const insetY = Math.ceil((Math.max(margins?.left ?? 0, margins?.right ?? 0) / 100) * dpi);
  const boxWidth = Math.max(1, pageWidth - 2 * insetX);
  const boxHeight = Math.max(1, pageHeight - 2 * insetY);
  const scale = Math.min(boxWidth / photo.width, boxHeight / photo.height);
  const width = Math.max(1, Math.floor(photo.width * scale));
  const height = Math.max(1, Math.floor(photo.height * scale));
  return {
    pageWidth,
    pageHeight,
    left: Math.floor((pageWidth - width) / 2),
    top: Math.floor((pageHeight - height) / 2),
    width,
    height,
  };
}

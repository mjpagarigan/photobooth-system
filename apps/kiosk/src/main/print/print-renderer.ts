import type { PaperMargins } from '@grace-booth/shared';
import { PRINT_4R_ASPECT } from '@grace-booth/shared';
import sharp, { type OverlayOptions } from 'sharp';

import { AppError } from '../errors.js';
import {
  BORDERLESS_REF_DPI,
  placeOn4rBorderless,
  placeOn4rLandscape,
  type BorderlessProfile,
  type PrintPlacement,
} from './print-layout.js';

const MAX_INPUT_PIXELS = 80_000_000;
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 } as const;
const BLEED_REF_WIDTH = 1_800;
const BLEED_REF_HEIGHT = 1_200;
const BLEED_EDGE_DEPTH = 18;
const BLEED_SMOOTH_WINDOW = 81;

export type PrintRenderOptions = {
  margins: PaperMargins | null;
  dpi: number;
  /** Absolute path of an operator-supplied printer ICC profile, or null to stay sRGB. */
  iccProfilePath: string | null;
  /** When set, renders a full-bleed borderless page with overscan compensation and edge bleed. */
  borderless?: BorderlessProfile | null;
};

export type RenderedPrintPage = { png: Buffer; placement: PrintPlacement };

/**
 * Renders a finished photo onto a 6 × 4 in landscape page.
 * When `options.borderless` is supplied, uses overscan-compensated placement surrounded by a
 * seamless edge-matched background bleed (never white outer borders). Otherwise fits and centers
 * inside the driver's printable area on white.
 */
export async function renderPhotoPage(
  photo: Uint8Array,
  options: PrintRenderOptions,
): Promise<RenderedPrintPage> {
  const image = sharp(photo, { failOn: 'warning', limitInputPixels: MAX_INPUT_PIXELS }).rotate();
  const metadata = await image.metadata();
  const width = metadata.autoOrient.width;
  const height = metadata.autoOrient.height;
  if (!width || !height) throw new AppError('print_source_invalid', 'The photo could not be read.');

  if (options.borderless) {
    return renderBorderlessBleedPhoto(photo, options.borderless, options);
  }

  const placement = placeOn4rLandscape({ width, height }, options.margins, options.dpi);
  const resized = await image
    .flatten({ background: WHITE })
    .resize(placement.width, placement.height, { fit: 'fill', kernel: 'lanczos3' })
    .toColourspace('srgb')
    .toBuffer();
  return finishPage(
    placement,
    [{ input: resized, left: placement.left, top: placement.top }],
    options,
  );
}

/**
 * Calibration chart: a 1 px outline exactly where the photo will land, a center cross, and
 * millimetre ticks measured from the paper edge so a ruler confirms size and border.
 */
export async function renderCalibrationPage(
  options: PrintRenderOptions,
): Promise<RenderedPrintPage> {
  const placement = placementForPage(options);
  const { pageWidth: w, pageHeight: h, left, top, width, height } = placement;
  const mm = options.dpi / 25.4;
  const ticks: string[] = [];
  for (let i = 1; i * mm < Math.min(w, h) / 2; i += 1) {
    const length = i % 10 === 0 ? 6 * mm : i % 5 === 0 ? 4 * mm : 2 * mm;
    const offset = Math.round(i * mm);
    ticks.push(
      `<line x1="${offset}" y1="${h / 2 - length / 2}" x2="${offset}" y2="${h / 2 + length / 2}"/>`,
      `<line x1="${w - offset}" y1="${h / 2 - length / 2}" x2="${w - offset}" y2="${h / 2 + length / 2}"/>`,
      `<line x1="${w / 2 - length / 2}" y1="${offset}" x2="${w / 2 + length / 2}" y2="${offset}"/>`,
      `<line x1="${w / 2 - length / 2}" y1="${h - offset}" x2="${w / 2 + length / 2}" y2="${h - offset}"/>`,
    );
  }
  const stroke = Math.max(1, Math.round(options.dpi / 300));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <g stroke="#000" stroke-width="${stroke}" fill="none" shape-rendering="crispEdges">
      <rect x="${left + stroke / 2}" y="${top + stroke / 2}" width="${width - stroke}" height="${height - stroke}"/>
      <line x1="${w / 2}" y1="${top}" x2="${w / 2}" y2="${top + height}"/>
      <line x1="${left}" y1="${h / 2}" x2="${left + width}" y2="${h / 2}"/>
      ${ticks.join('')}
    </g>
    <g fill="#000">${cornerMarks(left, top, width, height, Math.round(3 * mm))}</g>
  </svg>`;
  return finishPage(placement, [{ input: Buffer.from(svg), left: 0, top: 0 }], options);
}

/** Color test page: primaries, secondaries, an 11-step gray ramp and skin tones. */
export async function renderColorTestPage(options: PrintRenderOptions): Promise<RenderedPrintPage> {
  const placement = placementForPage(options);
  const { left, top, width, height } = placement;
  const swatches = [
    ['#ff0000', '#00ff00', '#0000ff', '#00ffff', '#ff00ff', '#ffff00'],
    ['#8d5524', '#c68642', '#e0ac69', '#f1c27d', '#ffdbac', '#ffe0bd'],
  ];
  const grays = Array.from({ length: 11 }, (_, index) => {
    const value = Math.round((255 * index) / 10)
      .toString(16)
      .padStart(2, '0');
    return `#${value}${value}${value}`;
  });
  const rows = [...swatches, grays];
  const rowHeight = height / rows.length;
  const rects = rows.flatMap((row, rowIndex) => {
    const cellWidth = width / row.length;
    return row.map(
      (color, column) =>
        `<rect x="${left + column * cellWidth}" y="${top + rowIndex * rowHeight}" width="${Math.ceil(cellWidth)}" height="${Math.ceil(rowHeight)}" fill="${color}"/>`,
    );
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${placement.pageWidth}" height="${placement.pageHeight}">${rects.join('')}</svg>`;
  return finishPage(placement, [{ input: Buffer.from(svg), left: 0, top: 0 }], options);
}

async function renderBorderlessBleedPhoto(
  photo: Uint8Array,
  profile: BorderlessProfile,
  options: PrintRenderOptions,
): Promise<RenderedPrintPage> {
  const placement = placeOn4rBorderless(options.dpi, profile);
  const refPlacement = placeOn4rBorderless(BORDERLESS_REF_DPI, profile);

  const scaledRaw = await sharp(photo, { failOn: 'warning', limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .flatten({ background: WHITE })
    .resize(placement.width, placement.height, { fit: 'fill', kernel: 'lanczos3' })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer();

  const refScaledRaw =
    placement.width === refPlacement.width && placement.height === refPlacement.height
      ? scaledRaw
      : await sharp(photo, { failOn: 'warning', limitInputPixels: MAX_INPUT_PIXELS })
          .rotate()
          .flatten({ background: WHITE })
          .resize(refPlacement.width, refPlacement.height, { fit: 'fill', kernel: 'lanczos3' })
          .toColourspace('srgb')
          .removeAlpha()
          .raw()
          .toBuffer();

  const refWarmField = buildRefBleedField(refScaledRaw, refPlacement);
  let warmPipeline = sharp(refWarmField, {
    raw: { width: BLEED_REF_WIDTH, height: BLEED_REF_HEIGHT, channels: 3 },
  }).blur(profile.bleedBlurRadius);
  if (placement.pageWidth !== BLEED_REF_WIDTH || placement.pageHeight !== BLEED_REF_HEIGHT) {
    warmPipeline = warmPipeline.resize(placement.pageWidth, placement.pageHeight, {
      fit: 'fill',
      kernel: 'cubic',
    });
  }
  const canvas = await warmPipeline.raw().toBuffer();

  const dpiScale = options.dpi / BORDERLESS_REF_DPI;
  const featherX = Math.max(1, profile.featherX * dpiScale);
  const featherY = Math.max(1, profile.featherY * dpiScale);
  compositeWithFeather(canvas, scaledRaw, placement, featherX, featherY);

  let out = sharp(canvas, {
    raw: { width: placement.pageWidth, height: placement.pageHeight, channels: 3 },
  }).withMetadata({ density: options.dpi });
  if (options.iccProfilePath) {
    out = out.withIccProfile(options.iccProfilePath);
  }
  const png = await out.png({ compressionLevel: 6 }).toBuffer();
  return { png, placement };
}

/**
 * Builds a seamless 1800 × 1200 edge-matched bleed field around the placed photo.
 * For warm-toned frames (e.g. gold/cream edges with foliage accents), dark foliage pixels are
 * filtered out so leaves never smear into the outer bleed; non-warm frames fall back to clean
 * median edge sampling.
 */
function buildRefBleedField(refScaled: Buffer, refPlacement: PrintPlacement): Buffer {
  const { left: padL, top: padT, width: nw, height: nh } = refPlacement;
  const depthX = Math.min(BLEED_EDGE_DEPTH, nw);
  const depthY = Math.min(BLEED_EDGE_DEPTH, nh);

  const topCol = sampleCleanEdge(nw, depthY, (i, d) => (d * nw + i) * 3, refScaled);
  const botCol = sampleCleanEdge(nw, depthY, (i, d) => ((nh - depthY + d) * nw + i) * 3, refScaled);
  const leftCol = sampleCleanEdge(nh, depthX, (i, d) => (i * nw + d) * 3, refScaled);
  const rightCol = sampleCleanEdge(
    nh,
    depthX,
    (i, d) => (i * nw + (nw - depthX + d)) * 3,
    refScaled,
  );

  const out = Buffer.allocUnsafe(BLEED_REF_WIDTH * BLEED_REF_HEIGHT * 3);
  const maxX = padL + nw - 1;
  const maxY = padT + nh - 1;

  for (let y = 0; y < BLEED_REF_HEIGHT; y += 1) {
    const cy = clampInt(y - padT, 0, nh - 1);
    const above = y < padT;
    const below = y > maxY;
    const dTop = above ? padT - y : 0;
    const dBot = below ? y - maxY : 0;
    const wtIn = above ? dTop + 1 : 1 / (Math.max(1, y - padT) + 1);
    const wbIn = below ? dBot + 1 : 1 / (Math.max(1, maxY - y) + 1);
    const wtOut = dTop + (above ? 1e-3 : 0);
    const wbOut = dBot + (below ? 1e-3 : 0);
    const sideOff = cy * 3;
    const lR = leftCol[sideOff] ?? 0;
    const lG = leftCol[sideOff + 1] ?? 0;
    const lB = leftCol[sideOff + 2] ?? 0;
    const rR = rightCol[sideOff] ?? 0;
    const rG = rightCol[sideOff + 1] ?? 0;
    const rB = rightCol[sideOff + 2] ?? 0;
    const rowOff = y * BLEED_REF_WIDTH * 3;

    for (let x = 0; x < BLEED_REF_WIDTH; x += 1) {
      const cx = clampInt(x - padL, 0, nw - 1);
      const leftOf = x < padL;
      const rightOf = x > maxX;
      const outside = above || below || leftOf || rightOf;
      let wt: number;
      let wb: number;
      let wl: number;
      let wr: number;
      if (outside) {
        wt = wtOut;
        wb = wbOut;
        wl = (leftOf ? padL - x : 0) + (leftOf ? 1e-3 : 0);
        wr = (rightOf ? x - maxX : 0) + (rightOf ? 1e-3 : 0);
      } else {
        wt = wtIn;
        wb = wbIn;
        wl = 1 / (Math.max(1, x - padL) + 1);
        wr = 1 / (Math.max(1, maxX - x) + 1);
      }
      const invSum = 1 / (wt + wb + wl + wr + 1e-6);
      const tOff = cx * 3;
      const dst = rowOff + x * 3;
      out[dst] = clampByte(
        ((topCol[tOff] ?? 0) * wt + (botCol[tOff] ?? 0) * wb + lR * wl + rR * wr) * invSum,
      );
      out[dst + 1] = clampByte(
        ((topCol[tOff + 1] ?? 0) * wt + (botCol[tOff + 1] ?? 0) * wb + lG * wl + rG * wr) * invSum,
      );
      out[dst + 2] = clampByte(
        ((topCol[tOff + 2] ?? 0) * wt + (botCol[tOff + 2] ?? 0) * wb + lB * wl + rB * wr) * invSum,
      );
    }
  }
  return out;
}

function sampleCleanEdge(
  length: number,
  depth: number,
  offsetAt: (index: number, depthIndex: number) => number,
  rgb: Buffer,
): Float32Array {
  const warmOut = new Float32Array(length * 3);
  const warmValid = new Uint8Array(length);
  const allOut = new Float32Array(length * 3);
  const rWarm: number[] = [];
  const gWarm: number[] = [];
  const bWarm: number[] = [];
  const rAll = new Array<number>(depth);
  const gAll = new Array<number>(depth);
  const bAll = new Array<number>(depth);
  let warmValidCount = 0;

  for (let i = 0; i < length; i += 1) {
    rWarm.length = 0;
    gWarm.length = 0;
    bWarm.length = 0;
    for (let d = 0; d < depth; d += 1) {
      const off = offsetAt(i, d);
      const r = rgb[off] ?? 0;
      const g = rgb[off + 1] ?? 0;
      const b = rgb[off + 2] ?? 0;
      rAll[d] = r;
      gAll[d] = g;
      bAll[d] = b;
      const lum = (r + g + b) / 3;
      if (lum > 165 && r - g > 8 && r > 185) {
        rWarm.push(r);
        gWarm.push(g);
        bWarm.push(b);
      }
    }
    const dst = i * 3;
    allOut[dst] = median(rAll, depth);
    allOut[dst + 1] = median(gAll, depth);
    allOut[dst + 2] = median(bAll, depth);
    if (rWarm.length > 0) {
      warmOut[dst] = median(rWarm, rWarm.length);
      warmOut[dst + 1] = median(gWarm, gWarm.length);
      warmOut[dst + 2] = median(bWarm, bWarm.length);
      warmValid[i] = 1;
      warmValidCount += 1;
    }
  }

  const chosen = warmValidCount >= Math.max(1, Math.floor(length * 0.15)) ? warmOut : allOut;
  if (chosen === warmOut && warmValidCount < length) {
    interpolateMissingEdge(chosen, warmValid, length);
  }
  return smoothEdge(chosen, length, BLEED_SMOOTH_WINDOW);
}

function median(values: number[], count: number): number {
  const slice = values.slice(0, count).sort((a, b) => a - b);
  const mid = count >> 1;
  return count % 2 === 1 ? (slice[mid] ?? 0) : ((slice[mid - 1] ?? 0) + (slice[mid] ?? 0)) * 0.5;
}

function interpolateMissingEdge(edge: Float32Array, valid: Uint8Array, length: number): void {
  let prev = -1;
  let i = 0;
  while (i < length) {
    if (valid[i]) {
      prev = i;
      i += 1;
      continue;
    }
    let next = i + 1;
    while (next < length && !valid[next]) next += 1;
    const hasNext = next < length;
    for (let k = i; k < next; k += 1) {
      const dst = k * 3;
      if (prev >= 0 && hasNext) {
        const frac = (k - prev) / (next - prev);
        const pOff = prev * 3;
        const nOff = next * 3;
        const p0 = edge[pOff] ?? 0;
        const p1 = edge[pOff + 1] ?? 0;
        const p2 = edge[pOff + 2] ?? 0;
        edge[dst] = p0 + ((edge[nOff] ?? 0) - p0) * frac;
        edge[dst + 1] = p1 + ((edge[nOff + 1] ?? 0) - p1) * frac;
        edge[dst + 2] = p2 + ((edge[nOff + 2] ?? 0) - p2) * frac;
      } else {
        const srcOff = (prev >= 0 ? prev : next) * 3;
        edge[dst] = edge[srcOff] ?? 0;
        edge[dst + 1] = edge[srcOff + 1] ?? 0;
        edge[dst + 2] = edge[srcOff + 2] ?? 0;
      }
    }
    i = next;
  }
}

function smoothEdge(edge: Float32Array, length: number, window: number): Float32Array {
  const half = Math.floor(window / 2);
  const smoothed = new Float32Array(length * 3);
  const invWindow = 1 / window;
  for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let k = -half; k <= half; k += 1) {
      sum += edge[clampInt(k, 0, length - 1) * 3 + c] ?? 0;
    }
    for (let i = 0; i < length; i += 1) {
      smoothed[i * 3 + c] = sum * invWindow;
      const outIdx = clampInt(i - half, 0, length - 1);
      const inIdx = clampInt(i + half + 1, 0, length - 1);
      sum += (edge[inIdx * 3 + c] ?? 0) - (edge[outIdx * 3 + c] ?? 0);
    }
  }
  return smoothed;
}

function compositeWithFeather(
  canvas: Buffer,
  photo: Buffer,
  placement: PrintPlacement,
  featherX: number,
  featherY: number,
): void {
  const { pageWidth, left: padL, top: padT, width: nw, height: nh } = placement;
  const tx = new Float32Array(nw);
  const ty = new Float32Array(nh);
  for (let x = 0; x < nw; x += 1) {
    const d = Math.min(x, nw - 1 - x);
    const u = Math.min(1, d / featherX);
    tx[x] = u * u * (3 - 2 * u);
  }
  for (let y = 0; y < nh; y += 1) {
    const d = Math.min(y, nh - 1 - y);
    const u = Math.min(1, d / featherY);
    ty[y] = u * u * (3 - 2 * u);
  }

  const innerStart = Math.min(nw, Math.ceil(featherX));
  const innerEnd = Math.max(innerStart, nw - Math.ceil(featherX));

  for (let y = 0; y < nh; y += 1) {
    const tyVal = ty[y] ?? 0;
    const srcRow = y * nw * 3;
    const dstRow = ((padT + y) * pageWidth + padL) * 3;
    if (tyVal >= 1 && innerEnd > innerStart) {
      for (let x = 0; x < innerStart; x += 1) {
        blendPixel(canvas, photo, dstRow + x * 3, srcRow + x * 3, tx[x] ?? 0);
      }
      photo.copy(canvas, dstRow + innerStart * 3, srcRow + innerStart * 3, srcRow + innerEnd * 3);
      for (let x = innerEnd; x < nw; x += 1) {
        blendPixel(canvas, photo, dstRow + x * 3, srcRow + x * 3, tx[x] ?? 0);
      }
    } else {
      for (let x = 0; x < nw; x += 1) {
        blendPixel(canvas, photo, dstRow + x * 3, srcRow + x * 3, (tx[x] ?? 0) * tyVal);
      }
    }
  }
}

function blendPixel(canvas: Buffer, photo: Buffer, dst: number, src: number, t: number): void {
  const inv = 1 - t;
  canvas[dst] = clampByte((photo[src] ?? 0) * t + (canvas[dst] ?? 0) * inv);
  canvas[dst + 1] = clampByte((photo[src + 1] ?? 0) * t + (canvas[dst + 1] ?? 0) * inv);
  canvas[dst + 2] = clampByte((photo[src + 2] ?? 0) * t + (canvas[dst + 2] ?? 0) * inv);
}

function clampInt(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function clampByte(value: number): number {
  const rounded = Math.round(value);
  return rounded < 0 ? 0 : rounded > 255 ? 255 : rounded;
}

function placementForPage(options: PrintRenderOptions): PrintPlacement {
  if (options.borderless) {
    return placeOn4rBorderless(options.dpi, options.borderless);
  }
  return placeOn4rLandscape({ width: PRINT_4R_ASPECT, height: 1 }, options.margins, options.dpi);
}

function cornerMarks(
  left: number,
  top: number,
  width: number,
  height: number,
  size: number,
): string {
  const right = left + width;
  const bottom = top + height;
  return [
    [left, top],
    [right - size, top],
    [left, bottom - size],
    [right - size, bottom - size],
  ]
    .map(([x, y]) => `<rect x="${x}" y="${y}" width="${size}" height="${Math.max(1, size / 6)}"/>`)
    .join('');
}

async function finishPage(
  placement: PrintPlacement,
  layers: OverlayOptions[],
  options: PrintRenderOptions,
): Promise<RenderedPrintPage> {
  let page = sharp({
    create: {
      width: placement.pageWidth,
      height: placement.pageHeight,
      channels: 3,
      background: WHITE,
    },
  })
    .composite(layers)
    .withMetadata({ density: options.dpi });
  if (options.iccProfilePath) {
    // Converts sRGB to the printer profile and embeds it; the helper draws without further ICM.
    page = page.withIccProfile(options.iccProfilePath);
  }
  const png = await page.png({ compressionLevel: 6 }).toBuffer();
  return { png, placement };
}

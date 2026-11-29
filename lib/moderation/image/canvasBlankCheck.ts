import { GatekeeperResult } from '../types';

export interface PixelVarianceMetrics {
  meanLuminance: number;
  luminanceStdDev: number;
  maxChannelStdDev: number;
  uniqueQuantizedColors: number;
}

/**
 * Pure pixel-stats evaluator (shared by browser canvas check and unit tests).
 * Expects RGBA Uint8ClampedArray/Uint8Array from a downsampled (e.g. 32x32) canvas.
 */
export function computeRgbaVarianceMetrics(pixels: ArrayLike<number>): PixelVarianceMetrics {
  const totalPixels = Math.floor(pixels.length / 4);
  if (totalPixels <= 0) {
    return {
      meanLuminance: 0,
      luminanceStdDev: 0,
      maxChannelStdDev: 0,
      uniqueQuantizedColors: 0,
    };
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;
  const lumas = new Float64Array(totalPixels);
  const quantized = new Set<number>();

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r = pixels[idx] ?? 0;
    const g = pixels[idx + 1] ?? 0;
    const b = pixels[idx + 2] ?? 0;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    sumR += r;
    sumG += g;
    sumB += b;
    sumL += luma;
    lumas[i] = luma;

    // 4-bit per channel quantization (4096 buckets) detects flat/solid screenshots cleanly
    const qr = r >> 4;
    const qg = g >> 4;
    const qb = b >> 4;
    quantized.add((qr << 8) | (qg << 4) | qb);
  }

  const meanR = sumR / totalPixels;
  const meanG = sumG / totalPixels;
  const meanB = sumB / totalPixels;
  const meanLuminance = sumL / totalPixels;

  let varR = 0;
  let varG = 0;
  let varB = 0;
  let varL = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const dr = (pixels[idx] ?? 0) - meanR;
    const dg = (pixels[idx + 1] ?? 0) - meanG;
    const db = (pixels[idx + 2] ?? 0) - meanB;
    const dl = lumas[i] - meanLuminance;
    varR += dr * dr;
    varG += dg * dg;
    varB += db * db;
    varL += dl * dl;
  }

  const stdR = Math.sqrt(varR / totalPixels);
  const stdG = Math.sqrt(varG / totalPixels);
  const stdB = Math.sqrt(varB / totalPixels);
  const luminanceStdDev = Math.sqrt(varL / totalPixels);

  return {
    meanLuminance,
    luminanceStdDev,
    maxChannelStdDev: Math.max(stdR, stdG, stdB),
    uniqueQuantizedColors: quantized.size,
  };
}

export function evaluatePixelVarianceMetrics(metrics: PixelVarianceMetrics): GatekeeperResult {
  const isPitchBlack = metrics.meanLuminance < 10 && metrics.luminanceStdDev < 8;
  const isSolidWhite = metrics.meanLuminance > 246 && metrics.luminanceStdDev < 8;
  const isUniformSolid =
    metrics.maxChannelStdDev < 6 &&
    metrics.luminanceStdDev < 6 &&
    metrics.uniqueQuantizedColors <= 4;

  if (isPitchBlack) {
    return {
      ok: false,
      field: 'photo',
      code: 'BLANK_OR_DUMMY_IMAGE',
      message:
        'This photo appears completely dark or covered. Please take a clear photo of the issue.',
    };
  }

  if (isSolidWhite || isUniformSolid) {
    return {
      ok: false,
      field: 'photo',
      code: 'BLANK_OR_DUMMY_IMAGE',
      message:
        'This image looks blank or solid-colored. Please upload a real photo of the problem.',
    };
  }

  return { ok: true };
}

/**
 * Browser-only <canvas> RGB pixel variance check (0 KB extra deps, <5 ms on 32x32 sample).
 * Fails open gracefully if browser canvas APIs are unavailable.
 */
export async function checkCanvasBlankOrDummy(source: File | string): Promise<GatekeeperResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: true };
  }

  let objectUrl: string | null = null;
  try {
    const srcUrl =
      typeof source === 'string'
        ? source
        : ((objectUrl = URL.createObjectURL(source)), objectUrl);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = srcUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { ok: true };

    ctx.drawImage(img, 0, 0, 32, 32);
    const { data } = ctx.getImageData(0, 0, 32, 32);
    const metrics = computeRgbaVarianceMetrics(data);
    return evaluatePixelVarianceMetrics(metrics);
  } catch {
    return { ok: true };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

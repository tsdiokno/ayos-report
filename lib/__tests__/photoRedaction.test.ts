import { describe, expect, it } from 'vitest';
import {
  boxIou,
  mapDetectBoxToSource,
  nonMaxSuppress,
  padAndClampBox,
  planRedactionFrame,
} from '@/lib/photoRedaction/geometry';
import { decodeYuNetOutputs, sigmoid, type YuNetTensor } from '@/lib/photoRedaction/yunet';
import type { RedactionBox } from '@/lib/photoRedaction/types';

function box(partial: Partial<RedactionBox>): RedactionBox {
  return { kind: 'face', score: 0.9, x: 0, y: 0, w: 10, h: 10, ...partial };
}

/**
 * Regression guards for the redaction geometry. A stride/prior mistake here does not throw:
 * it silently blurs the wrong region of a citizen's photo, so the mapping is pinned exactly.
 */
describe('photoRedaction geometry', () => {
  it('letterboxes a 4:3 photo into a stride-aligned frame without distortion', () => {
    const plan = planRedactionFrame({ width: 4000, height: 3000 }, 640);
    expect(plan.scale).toBeCloseTo(0.16, 5);
    expect(plan.contentWidth).toBe(640);
    expect(plan.contentHeight).toBe(480);
    // 480 is already a multiple of 32, so no vertical padding is needed.
    expect(plan.frameHeight).toBe(480);
    expect(plan.frameWidth).toBe(640);
    expect(plan.offsetY).toBe(0);
  });

  it('pads up to the 32 px stride and never upscales a small photo', () => {
    const plan = planRedactionFrame({ width: 200, height: 100 }, 640);
    expect(plan.scale).toBe(1);
    expect(plan.frameWidth).toBe(224); // ceil(200 / 32) * 32
    expect(plan.frameHeight).toBe(128);
    expect(plan.offsetX).toBe(12); // centred
    expect(plan.offsetY).toBe(14);
  });

  it('maps a detect box back to source pixels (inverse of the letterbox)', () => {
    const plan = planRedactionFrame({ width: 4000, height: 3000 }, 640);
    const source = mapDetectBoxToSource(box({ x: 64, y: 48, w: 32, h: 32 }), plan);
    expect(source.x).toBeCloseTo(400, 3);
    expect(source.y).toBeCloseTo(300, 3);
    expect(source.w).toBeCloseTo(200, 3);
    expect(source.h).toBeCloseTo(200, 3);
  });

  it('pads, enforces a minimum size, and clips to the frame', () => {
    const padded = padAndClampBox(box({ x: 50, y: 50, w: 100, h: 100 }), 0.1, 24, {
      w: 400,
      h: 400,
    });
    expect(padded).not.toBeNull();
    expect(padded!.x).toBeCloseTo(40, 5);
    expect(padded!.w).toBeCloseTo(120, 5);

    // A 2 px detection is grown to the minimum, then clipped to the frame edge.
    const tiny = padAndClampBox(box({ x: 399, y: 10, w: 2, h: 2 }), 0, 24, { w: 400, h: 400 });
    expect(tiny).not.toBeNull();
    expect(tiny!.w).toBeLessThanOrEqual(24);
    expect(tiny!.x + tiny!.w).toBeLessThanOrEqual(400);

    // Entirely outside the frame: nothing to draw.
    expect(
      padAndClampBox(box({ x: 900, y: 900, w: 10, h: 10 }), 0, 24, { w: 400, h: 400 })
    ).toBeNull();
  });

  it('computes overlap and suppresses lower-scoring duplicates', () => {
    const a = box({ score: 0.9, x: 0, y: 0, w: 20, h: 20 });
    const b = box({ score: 0.8, x: 0, y: 0, w: 20, h: 20 });
    const c = box({ score: 0.7, x: 200, y: 200, w: 20, h: 20 });
    expect(boxIou(a, b)).toBeCloseTo(1, 5);
    expect(boxIou(a, c)).toBe(0);
    expect(nonMaxSuppress([b, c, a], 0.35, 32).map((kept) => kept.score)).toEqual([0.9, 0.7]);
    expect(nonMaxSuppress([a, b, c], 0.35, 1)).toHaveLength(1);
  });
});


describe('YuNet output decoding', () => {
  const frame = { width: 64, height: 64 };

  /**
   * Builds one stride's heads. `priors` maps a prior index to its logits/offsets; every other
   * prior stays below threshold, which is what a real frame looks like.
   */
  function buildStride(
    stride: number,
    priors: Record<number, { cls: number; obj: number; bbox: [number, number, number, number] }>
  ): YuNetTensor[] {
    const cols = Math.floor(frame.width / stride);
    const rows = Math.floor(frame.height / stride);
    const count = cols * rows;
    const cls = new Float32Array(count);
    const obj = new Float32Array(count);
    const bbox = new Float32Array(count * 4);
    for (const [key, value] of Object.entries(priors)) {
      const index = Number(key);
      cls[index] = value.cls;
      obj[index] = value.obj;
      bbox.set(value.bbox, index * 4);
    }
    return [
      { name: `cls_${stride}`, dims: [1, count, 1], data: cls },
      { name: `obj_${stride}`, dims: [1, count, 1], data: obj },
      { name: `bbox_${stride}`, dims: [1, count, 4], data: bbox },
      { name: `kps_${stride}`, dims: [1, count, 10], data: new Float32Array(count * 10) },
    ];
  }

  it('anchors a prior box on its cell and scores it with sqrt(sigmoid(cls)*sigmoid(obj))', () => {
    // index 9 in an 8x8 grid => row 1, col 1; dx/dy 0.5 centres it in the cell.
    const tensors = buildStride(8, { 9: { cls: 4, obj: 4, bbox: [0.5, 0.5, 0, 0] } });
    const boxes = decodeYuNetOutputs(tensors, frame, { scoreThreshold: 0.6 });
    expect(boxes).toHaveLength(1);
    const [face] = boxes;
    expect(face.kind).toBe('face');
    expect(face.score).toBeCloseTo(Math.sqrt(sigmoid(4) * sigmoid(4)), 6);
    expect(face.x).toBeCloseTo(8, 5);
    expect(face.y).toBeCloseTo(8, 5);
    expect(face.w).toBeCloseTo(8, 5);
    expect(face.h).toBeCloseTo(8, 5);
  });

  it('drops priors below the score threshold and malformed heads', () => {
    const weak = buildStride(8, { 9: { cls: -6, obj: -6, bbox: [0.5, 0.5, 0, 0] } });
    expect(decodeYuNetOutputs(weak, frame, { scoreThreshold: 0.6 })).toHaveLength(0);

    const truncated: YuNetTensor[] = [
      { name: 'cls_8', dims: [1, 64, 1], data: new Float32Array(4) },
      { name: 'obj_8', dims: [1, 64, 1], data: new Float32Array(4) },
      { name: 'bbox_8', dims: [1, 64, 4], data: new Float32Array(4) },
    ];
    expect(decodeYuNetOutputs(truncated, frame, { scoreThreshold: 0.6 })).toHaveLength(0);
  });

  it('reads strides from the tensor names so multi-stride exports all contribute', () => {
    const tensors = [
      ...buildStride(8, { 9: { cls: 4, obj: 4, bbox: [0.5, 0.5, 0, 0] } }),
      ...buildStride(16, { 0: { cls: 4, obj: 4, bbox: [0.5, 0.5, 0, 0] } }),
    ];
    const boxes = decodeYuNetOutputs(tensors, frame, { scoreThreshold: 0.6 });
    expect(boxes).toHaveLength(2);
    // stride 16, prior 0 => row 0, col 0, centred at (8, 8) with a 16 px box.
    const coarse = boxes.find((candidate) => candidate.w === 16);
    expect(coarse?.x).toBeCloseTo(0, 5);
  });
});

import { describe, expect, it } from 'vitest';
import {
  boxIou,
  mapDetectBoxToSource,
  nonMaxSuppress,
  padAndClampBox,
  planRedactionFrame,
} from '@/lib/photoRedaction/geometry';
import { decodeYuNetOutputs, sigmoid, type YuNetTensor } from '@/lib/photoRedaction/yunet';
import { decodePlateOutputs, type PlateTensor } from '@/lib/photoRedaction/plates';
import { decideRedactionGate } from '@/lib/photoRedaction/gate';
import {
  containImageRect,
  toDisplayRect,
  toNormalizedBox,
  toSourceBoxes,
} from '@/lib/photoRedaction/manualBoxes';
import type { RedactionBox, RedactionSkipReason } from '@/lib/photoRedaction/types';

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

/**
 * The redaction policy matrix. `best_effort` must never block (a citizen on a 2G phone still
 * has to be able to file a report), and `require` must never let an unredacted photo through —
 * except when this deployment ships no weights at all, where blocking would be unpostable.
 */
describe('redaction gate', () => {
  const detectionReasons: RedactionSkipReason[] = [
    'skipped_connection',
    'models_unavailable',
    'budget_exceeded',
  ];

  it('always allows a photo the detectors resolved', () => {
    for (const policy of ['best_effort', 'require'] as const) {
      expect(decideRedactionGate({ applied: true }, policy)).toEqual({
        action: 'allow',
        unredacted: false,
      });
      expect(decideRedactionGate({ applied: false, reason: 'no_detections' }, policy)).toEqual({
        action: 'allow',
        unredacted: false,
      });
    }
  });

  it('passes a deployment with no weights, flagged as unredacted, under both policies', () => {
    for (const policy of ['best_effort', 'require'] as const) {
      expect(decideRedactionGate({ applied: false, reason: 'disabled' }, policy)).toEqual({
        action: 'allow',
        unredacted: true,
      });
    }
  });

  it('lets best_effort continue with a flagged photo when the step could not run', () => {
    for (const reason of detectionReasons) {
      expect(decideRedactionGate({ applied: false, reason }, 'best_effort')).toEqual({
        action: 'allow',
        unredacted: true,
      });
    }
    expect(decideRedactionGate({ applied: false, reason: 'unsupported' }, 'best_effort')).toEqual({
      action: 'allow',
      unredacted: true,
    });
  });

  it('blocks under require, and only marks an unsupported browser as non-retryable', () => {
    for (const reason of detectionReasons) {
      expect(decideRedactionGate({ applied: false, reason }, 'require')).toEqual({
        action: 'block',
        reason,
        retryable: true,
      });
    }
    expect(decideRedactionGate({ applied: false, reason: 'unsupported' }, 'require')).toEqual({
      action: 'block',
      reason: 'unsupported',
      retryable: false,
    });
  });
});

describe('square detect frame (static-input detectors)', () => {
  it('pads a 4:3 photo into an exact square without distortion', () => {
    const plan = planRedactionFrame({ width: 4000, height: 3000 }, 320, { mode: 'square' });
    expect(plan.frameWidth).toBe(320);
    expect(plan.frameHeight).toBe(320);
    expect(plan.contentWidth).toBe(320);
    expect(plan.contentHeight).toBe(240);
    expect(plan.offsetX).toBe(0);
    expect(plan.offsetY).toBe(40);
    expect(plan.scale).toBeCloseTo(0.08, 6);
  });

  it('never upscales a small photo and still returns the square frame', () => {
    const plan = planRedactionFrame({ width: 200, height: 100 }, 320, { mode: 'square' });
    expect(plan.scale).toBe(1);
    expect(plan.contentWidth).toBe(200);
    expect(plan.contentHeight).toBe(100);
    expect(plan.offsetX).toBe(60);
    expect(plan.offsetY).toBe(110);
  });
});

describe('plate output decoding', () => {
  const frame = { width: 640, height: 640 };
  const options = { scoreThreshold: 0.4, minPx: 18, minAspect: 1.5, maxAspect: 8 };

  function rows(values: number[][]): PlateTensor {
    return {
      name: 'dets',
      dims: [1, values.length, 6],
      data: new Float32Array(values.flat()),
    };
  }

  it('decodes row-major detections and drops a low score', () => {
    const boxes = decodePlateOutputs(
      [
        rows([
          [100, 200, 220, 240, 0.9, 0], // 120x40 => 3:1
          [10, 10, 60, 50, 0.1, 0], // below threshold
        ]),
      ],
      frame,
      options
    );
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ kind: 'plate', x: 100, y: 200, w: 120, h: 40 });
  });

  it('decodes the transposed [1, 6, N] export identically', () => {
    const source = [
      [100, 200, 220, 240, 0.9, 0],
      [10, 10, 60, 50, 0.1, 0],
    ];
    const rowCount = source.length;
    const data = new Float32Array(rowCount * 6);
    for (let column = 0; column < 6; column += 1) {
      for (let row = 0; row < rowCount; row += 1) {
        data[column * rowCount + row] = source[row][column];
      }
    }
    const boxes = decodePlateOutputs(
      [{ name: 'dets', dims: [1, 6, rowCount], data }],
      frame,
      options
    );
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ x: 100, y: 200, w: 120, h: 40 });
  });

  it('rejects a square, a sub-minimum short side, and a truncated buffer', () => {
    // 1:1 is a sign or a window, not a plate.
    expect(decodePlateOutputs([rows([[100, 100, 200, 200, 0.9, 0]])], frame, options)).toHaveLength(
      0
    );
    // 40x10 is below `minPx` on its short side.
    expect(decodePlateOutputs([rows([[100, 100, 140, 110, 0.9, 0]])], frame, options)).toHaveLength(
      0
    );
    // A buffer shorter than rows*cols must not be read.
    expect(
      decodePlateOutputs([{ name: 'dets', dims: [1, 4, 6], data: new Float32Array(6) }], frame, options)
    ).toHaveLength(0);
  });

  it('clamps a detection that runs past the frame edge instead of dropping it', () => {
    const boxes = decodePlateOutputs([rows([[600, 600, 700, 620, 0.9, 0]])], frame, options);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].w).toBeLessThanOrEqual(40);
    expect(boxes[0].x + boxes[0].w).toBeLessThanOrEqual(640);
  });
});

describe('manual redaction geometry', () => {
  it('maps the drawn photo into an object-contain container', () => {
    const rect = containImageRect({ width: 2000, height: 1000 }, { width: 800, height: 450 });
    expect(rect).toMatchObject({ x: 0, y: 25, w: 800, h: 400 });
    expect(rect.scale).toBeCloseTo(0.4, 6);
  });

  it('normalizes a drag, clips it to the photo, and rejects a mis-tap', () => {
    const rect = containImageRect({ width: 2000, height: 1000 }, { width: 800, height: 450 });

    // A drag starting on the letterbox padding is clipped to the photo edge.
    const box = toNormalizedBox({ x: -40, y: 25, w: 240, h: 200 }, rect);
    expect(box).not.toBeNull();
    expect(box!.x).toBeCloseTo(0, 6);
    expect(box!.y).toBeCloseTo(0, 6);
    expect(box!.w).toBeCloseTo(0.25, 6);
    expect(box!.h).toBeCloseTo(0.5, 6);

    // Dragged right-to-left and bottom-to-top still produces a positive box.
    const reversed = toNormalizedBox({ x: 600, y: 300, w: -200, h: -100 }, rect);
    expect(reversed!.x).toBeCloseTo(0.5, 6);
    expect(reversed!.w).toBeCloseTo(0.25, 6);

    // Too small on screen: a mis-tap, not a redaction.
    expect(toNormalizedBox({ x: 100, y: 100, w: 6, h: 6 }, rect)).toBeNull();
  });

  it('converts normalized boxes to source pixels with a minimum size and a clamp', () => {
    const boxes = toSourceBoxes([{ x: 0.5, y: 0.5, w: 0.25, h: 0.25 }], { w: 400, h: 200 }, 24);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ kind: 'manual', x: 200, y: 100, w: 100, h: 50 });

    // A hairline selection is grown so the upload downscale cannot leave it readable.
    const tiny = toSourceBoxes([{ x: 0.5, y: 0.5, w: 0.001, h: 0.001 }], { w: 400, h: 200 }, 24);
    expect(tiny[0].w).toBeGreaterThanOrEqual(24);
    expect(tiny[0].h).toBeGreaterThanOrEqual(24);

    // Nothing visible survives an off-photo box.
    expect(toSourceBoxes([{ x: 2, y: 2, w: 0.1, h: 0.1 }], { w: 400, h: 200 }, 24)).toHaveLength(0);
  });

  it('round-trips a normalized box back to the same screen rectangle', () => {
    const rect = containImageRect({ width: 2000, height: 1000 }, { width: 800, height: 450 });
    expect(toDisplayRect({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, rect)).toMatchObject({
      x: 200,
      y: 225,
      w: 400,
      h: 200,
    });
  });
});

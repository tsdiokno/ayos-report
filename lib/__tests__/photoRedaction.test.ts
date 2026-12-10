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
import { classifyRunFailure, describeRunFailure } from '@/lib/photoRedaction/runFailure';
import { decideRedactionGate } from '@/lib/photoRedaction/gate';
import { describeRedactionFacts } from '@/lib/photoRedaction/notices';
import type {
  RedactionBox,
  RedactionRecord,
  RedactionSkipReason,
} from '@/lib/photoRedaction/types';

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
 * The cause code is what a copied report carries instead of the runtime's message, so the closed
 * vocabulary is pinned here. The regression it guards: ONNX Runtime's refusal for a kernel it
 * cannot execute quotes `quantize_linear.cc` and `TensorShape` in one string, so `shape` matched
 * first and every report pointed the next fix at the detect frame instead of the model artifact.
 */
describe('redaction run-failure classification', () => {
  const ortKernelRefusal = new Error(
    'failed to call OrtRun(). ERROR_CODE: 1, ERROR_MESSAGE: /build/onnxruntime/core/providers/cpu/' +
      'quantization/quantize_linear.cc:81 void onnxruntime::PrepareForQDQ(const TensorShape &, ' +
      'const Tensor &, const Tensor *, int64_t, int64_t, int64_t &, int64_t &, int64_t &) ' +
      'quant_block_size == 0 was false. block_size must be 0 for per-tensor quantization.'
  );

  it('names a block-quantized kernel refusal instead of blaming the frame', () => {
    expect(classifyRunFailure(ortKernelRefusal)).toBe('quant');
    expect(describeRunFailure(ortKernelRefusal)).toBe('Error:quant');
  });

  it('keeps a genuine shape or dtype fault under its own cause', () => {
    expect(classifyRunFailure(new Error('Got invalid dimensions for input: input'))).toBe('shape');
    expect(describeRunFailure(new Error('tensor(float) expected but got tensor(uint8)'))).toBe(
      'Error:dtype'
    );
  });

  it('never invents a cause for an unrecognised message', () => {
    // No suffix at all: `:unknown` would add noise without adding a fact.
    expect(describeRunFailure(new Error('boom'))).toBe('Error');
    expect(describeRunFailure(new Error('Redaction detection overran its budget'))).toBe('Error');
  });
});

/**
 * The redaction policy matrix. `best_effort` must never block (a citizen on a 2G phone still
 * has to be able to file a report), and `require` must never let an unredacted photo through —
 * except when this deployment ships no weights at all, where blocking would be unpostable.
 */
describe('redaction gate', () => {
  const detectionReasons: RedactionSkipReason[] = [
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

  /**
   * A failure the step already retried on a freshly built session cannot be fixed by a tap, so
   * `best_effort` must let the photo through: otherwise a device whose wasm kernel refuses the
   * detector can never post a report, which is worse than the announced unredacted advisory.
   */
  it('stops offering a retry once the step exhausted its own recovery', () => {
    for (const reason of detectionReasons) {
      expect(decideRedactionGate({ applied: false, reason, recovered: true }, 'best_effort')).toEqual({
        action: 'allow',
        unredacted: true,
      });
      expect(decideRedactionGate({ applied: false, reason, recovered: true }, 'require')).toEqual({
        action: 'block',
        reason,
        retryable: false,
      });
    }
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

  /**
   * The face pass runs on this mode (the shipped YuNet export is static `1x3x640x640`), so a box
   * mapped back through a square plan must have both letterbox offsets subtracted — otherwise the
   * blur lands beside the face on every non-square photo.
   */
  it('maps a detect box back to source pixels through a square plan', () => {
    const portrait = planRedactionFrame({ width: 3000, height: 4000 }, 640, { mode: 'square' });
    expect(portrait).toMatchObject({
      frameWidth: 640,
      frameHeight: 640,
      contentWidth: 480,
      contentHeight: 640,
      offsetX: 80,
      offsetY: 0,
    });
    const portraitBox = mapDetectBoxToSource(box({ x: 96, y: 32, w: 32, h: 32 }), portrait);
    expect(portraitBox.x).toBeCloseTo(100, 3);
    expect(portraitBox.y).toBeCloseTo(200, 3);
    expect(portraitBox.w).toBeCloseTo(200, 3);
    expect(portraitBox.h).toBeCloseTo(200, 3);

    const landscape = planRedactionFrame({ width: 4000, height: 3000 }, 640, { mode: 'square' });
    expect(landscape).toMatchObject({
      contentWidth: 640,
      contentHeight: 480,
      offsetX: 0,
      offsetY: 80,
    });
    const landscapeBox = mapDetectBoxToSource(box({ x: 32, y: 112, w: 32, h: 32 }), landscape);
    expect(landscapeBox.x).toBeCloseTo(200, 3);
    expect(landscapeBox.y).toBeCloseTo(200, 3);
    expect(landscapeBox.w).toBeCloseTo(200, 3);
    expect(landscapeBox.h).toBeCloseTo(200, 3);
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

/**
 * The facts string is what a citizen copies when the blur fails (`lib/failureManifest.ts` renders
 * it under the preview). Without it no reference row renders at all, so its contents are pinned:
 * verdict, counts and the thrown error class — never a message, a byte or a coordinate.
 */
describe('redaction failure facts', () => {
  const record = (partial: Partial<RedactionRecord> = {}): RedactionRecord => ({
    status: 'applied',
    faces: 0,
    plates: 0,
    detector: 'yunet',
    coldStart: false,
    ...partial,
  });

  it('names the status, the counts and the thrown error class', () => {
    expect(describeRedactionFacts(record({ status: 'detect_failed', detail: 'RuntimeError' }))).toBe(
      'status=detect_failed faces=0 plates=0 err=RuntimeError'
    );
    expect(describeRedactionFacts(record({ status: 'budget_exceeded', plates: 1 }))).toBe(
      'status=budget_exceeded faces=0 plates=1'
    );
  });

  it('names the failed dependency only while the models are unavailable', () => {
    expect(
      describeRedactionFacts(record({ status: 'models_unavailable' }), 'runtime_unavailable')
    ).toBe('status=models_unavailable faces=0 plates=0 setup=runtime_unavailable');
    // A setup reason beside a resolved status would tell a second, contradictory story.
    expect(describeRedactionFacts(record({ faces: 2 }), 'network')).toBe(
      'status=applied faces=2 plates=0'
    );
    expect(
      describeRedactionFacts(record({ status: 'models_unavailable' }), 'weights_missing')
    ).toContain('setup=weights_missing');
  });

  it('carries no byte count, coordinate, key or token', () => {
    const line = describeRedactionFacts(
      record({ status: 'models_unavailable', detail: 'AbortError' }),
      'network'
    );
    expect(line).toBe('status=models_unavailable faces=0 plates=0 setup=network err=AbortError');
    expect(line).not.toMatch(/bytes|lat=|lng=|r2|token/i);
  });
});

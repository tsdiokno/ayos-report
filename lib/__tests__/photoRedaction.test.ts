import { describe, expect, it } from 'vitest';
import {
  boxIou,
  mapDetectBoxToSource,
  nonMaxSuppress,
  padAndClampBox,
  planDetectFrames,
  planRedactionFrame,
  translateBox,
} from '@/lib/photoRedaction/geometry';
import { decodeYuNetOutputs, sigmoid, type YuNetTensor } from '@/lib/photoRedaction/yunet';
import { decodePlateOutputs, type PlateTensor } from '@/lib/photoRedaction/plates';
import { classifyRunFailure, describeRunFailure } from '@/lib/photoRedaction/runFailure';
import { decideRedactionGate } from '@/lib/photoRedaction/gate';
import {
  describeRedactionFacts,
  describeRedactionOutcome,
} from '@/lib/photoRedaction/notices';
import {
  clampRegion,
  measureEdgeEnergy,
  paintRegion,
  type RedactionPaintDeps,
} from '@/lib/photoRedaction/paint';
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

  /**
   * Redaction runs a lower score floor than tracking, so the geometric guard is what keeps a
   * texture artefact from being blurred: YuNet's box axes are independent (`exp(dw)` by `exp(dh)`).
   */
  it('drops a wildly non-square box when a redaction aspect window is set', () => {
    const wide = buildStride(8, { 9: { cls: 4, obj: 4, bbox: [0.5, 0.5, Math.log(4), 0] } });
    expect(decodeYuNetOutputs(wide, frame, { scoreThreshold: 0.6 })).toHaveLength(1);
    expect(
      decodeYuNetOutputs(wide, frame, { scoreThreshold: 0.6, minAspect: 0.5, maxAspect: 2 })
    ).toHaveLength(0);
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

/**
 * The coarse-to-fine frame plan. This is what makes the detector see the photo's own pixels: its
 * frame is static 640 while the uploaded canvas is 1200, so a single whole-photo pass resamples a
 * 20 px face to 10.7 px. Pinned here because a plan that misses a region — or that maps a crop with
 * the whole-photo plan instead of its own — silently leaves a face unblurred.
 */
describe('coarse-to-fine frame plan', () => {
  const source = { width: 1200, height: 900 };
  const plan = (overrides: Partial<Parameters<typeof planDetectFrames>[1]> = {}) =>
    planDetectFrames(source, {
      maxPx: 640,
      mode: 'square' as const,
      gridMax: 2,
      overlapRatio: 0.15,
      ...overrides,
    });

  it('runs the whole photo first, then native crops over every corner of it', () => {
    const frames = plan();
    expect(frames).toHaveLength(5);

    const [whole, ...crops] = frames;
    expect(whole.crop).toEqual({ x: 0, y: 0, w: 1200, h: 900 });
    expect(whole.plan.scale).toBeCloseTo(640 / 1200, 6);

    for (const crop of crops) {
      // Finer than the whole-photo pass, and never invented pixels.
      expect(crop.plan.scale).toBeGreaterThan(whole.plan.scale * 1.5);
      expect(crop.plan.scale).toBeLessThanOrEqual(1);
    }

    const { w: cropWidth, h: cropHeight } = crops[0].crop;
    const xs = [...new Set(crops.map((crop) => crop.crop.x))].sort((a, b) => a - b);
    const ys = [...new Set(crops.map((crop) => crop.crop.y))].sort((a, b) => a - b);
    expect(xs[0]).toBe(0);
    expect(ys[0]).toBe(0);
    expect(xs[xs.length - 1] + cropWidth).toBeGreaterThanOrEqual(source.width);
    expect(ys[ys.length - 1] + cropHeight).toBeGreaterThanOrEqual(source.height);
    // ...with no gap at a seam: the overlap is what makes that true.
    for (let index = 1; index < xs.length; index += 1) {
      expect(xs[index]).toBeLessThan(xs[index - 1] + cropWidth);
    }
    for (let index = 1; index < ys.length; index += 1) {
      expect(ys[index]).toBeLessThan(ys[index - 1] + cropHeight);
    }
  });

  it('maps a crop detection back into whole-photo pixels', () => {
    const frames = plan();
    const crop = frames[frames.length - 1];
    const mapped = translateBox(
      mapDetectBoxToSource(
        box({
          x: crop.plan.offsetX,
          y: crop.plan.offsetY,
          w: crop.plan.scale * 10,
          h: crop.plan.scale * 10,
        }),
        crop.plan
      ),
      crop.crop
    );
    expect(mapped.x).toBeCloseTo(crop.crop.x, 5);
    expect(mapped.y).toBeCloseTo(crop.crop.y, 5);
    expect(mapped.w).toBeCloseTo(10, 5);
  });

  it('collapses to the whole-photo pass when the photo already fits the frame', () => {
    for (const small of [
      { width: 500, height: 400 },
      { width: 640, height: 480 },
    ]) {
      const frames = planDetectFrames(small, {
        maxPx: 640,
        mode: 'square',
        gridMax: 2,
        overlapRatio: 0.15,
      });
      expect(frames).toHaveLength(1);
      expect(frames[0].crop).toEqual({
        x: 0,
        y: 0,
        w: small.width,
        h: small.height,
      });
    }
  });

  it('honours gridMax = 1, which is the pre-plan behaviour', () => {
    expect(plan({ gridMax: 1 })).toHaveLength(1);
  });

  it('never upscales, including a portrait canvas', () => {
    const frames = planDetectFrames(
      { width: 900, height: 1200 },
      { maxPx: 640, mode: 'square', gridMax: 2, overlapRatio: 0.15 }
    );
    expect(frames).toHaveLength(5);
    for (const frame of frames) expect(frame.plan.scale).toBeLessThanOrEqual(1);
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

type ReadbackMode = 'detail' | 'flat' | 'throw';

interface StubEnv {
  ctx: CanvasRenderingContext2D;
  deps: RedactionPaintDeps;
  fills: { x: number; y: number; w: number; h: number }[];
  draws: { sx: number; sy: number; sw: number; sh: number }[];
}

/**
 * A canvas stub whose readback is the only thing the decision may depend on: the first probe (before)
 * always sees detail, every later probe sees `after`. `throw` models a blocked `getImageData`.
 */
function makeStubEnv(after: ReadbackMode): StubEnv {
  const fills: StubEnv['fills'] = [];
  const draws: StubEnv['draws'] = [];
  let reads = 0;

  const makeCanvas = (width: number, height: number): HTMLCanvasElement => {
    const canvas = {
      width,
      height,
      getContext: () => context,
    };
    const context = {
      canvas,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      fillStyle: '#000',
      save: () => {},
      restore: () => {},
      drawImage: (...args: unknown[]) => {
        if (args.length >= 5) {
          draws.push({
            sx: Number(args[1]),
            sy: Number(args[2]),
            sw: Number(args[3]),
            sh: Number(args[4]),
          });
        }
      },
      fillRect: (x: number, y: number, w: number, h: number) => {
        fills.push({ x, y, w, h });
      },
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        reads += 1;
        const mode = reads === 1 ? 'detail' : after;
        if (mode === 'throw') throw new Error('SecurityError');
        const data = new Uint8ClampedArray(w * h * 4);
        for (let index = 0; index < w * h; index += 1) {
          const value =
            mode === 'flat'
              ? 128
              : ((index % w) * 37 + Math.floor(index / w) * 11) % 256;
          data[index * 4] = value;
          data[index * 4 + 1] = value;
          data[index * 4 + 2] = value;
          data[index * 4 + 3] = 255;
        }
        return { data, width: w, height: h };
      },
    };
    return canvas as unknown as HTMLCanvasElement;
  };

  const root = makeCanvas(200, 160);
  return {
    ctx: root.getContext('2d') as unknown as CanvasRenderingContext2D,
    deps: { createCanvas: makeCanvas },
    fills,
    draws,
  };
}

/**
 * The paint path's contract: a box ends hidden, and the treatment that landed is reported.
 * The readback is the only oracle — the stub draws nothing — so this pins the fail-closed branch
 * that an engine with no working canvas filter used to fall through.
 */
describe('redaction patch treatment', () => {
  const region = { x: 40, y: 32, w: 96, h: 80 };

  it('covers the region flat when the readback never changes', () => {
    const env = makeStubEnv('detail');
    expect(paintRegion(env.ctx, region, 'auto', env.deps)).toBe('fill');
    expect(env.fills).toEqual([region]);
  });

  it('covers the region flat when the readback is blocked', () => {
    const env = makeStubEnv('throw');
    expect(paintRegion(env.ctx, region, 'blur', env.deps)).toBe('fill');
    expect(env.fills).toHaveLength(1);
  });

  it('covers a box too small for the pyramid even when its readback is flat', () => {
    const env = makeStubEnv('flat');
    expect(paintRegion(env.ctx, { x: 10, y: 10, w: 8, h: 8 }, 'auto', env.deps)).toBe('fill');
    expect(env.fills).toEqual([{ x: 10, y: 10, w: 8, h: 8 }]);
  });

  it('reports the resolved treatment when the detail falls away', () => {
    const smooth = makeStubEnv('flat');
    expect(paintRegion(smooth.ctx, region, 'auto', smooth.deps)).toBe('blur');
    expect(smooth.fills).toHaveLength(0);

    const mosaic = makeStubEnv('flat');
    expect(paintRegion(mosaic.ctx, region, 'mosaic', mosaic.deps)).toBe('mosaic');
  });

  it('reads the box itself, never a padded window', () => {
    const env = makeStubEnv('flat');
    paintRegion(env.ctx, region, 'auto', env.deps);
    expect(env.draws).toContainEqual({
      sx: region.x,
      sy: region.y,
      sw: region.w,
      sh: region.h,
    });
    for (const draw of env.draws) {
      expect(draw.sw).toBeLessThanOrEqual(region.w);
      expect(draw.sh).toBeLessThanOrEqual(region.h);
      expect(draw.sx).toBeGreaterThanOrEqual(0);
      expect(draw.sy).toBeGreaterThanOrEqual(0);
    }
  });

  it('names the treatment in the copied facts', () => {
    expect(
      describeRedactionFacts({
        status: 'applied',
        faces: 1,
        plates: 0,
        detector: 'yunet',
        coldStart: false,
        treatment: 'fill',
      })
    ).toBe('status=applied treatment=fill faces=1 plates=0');
  });

  it('does not call a flat cover a blur', () => {
    expect(
      describeRedactionOutcome({
        status: 'applied',
        faces: 1,
        plates: 0,
        detector: 'yunet',
        coldStart: false,
        treatment: 'fill',
      })
    ).toBe('1 face covered on your device before upload.');
  });
});

describe('redaction edge energy', () => {
  const rgba = (width: number, height: number, value: (x: number, y: number) => number) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const luma = value(x, y);
        data[index] = luma;
        data[index + 1] = luma;
        data[index + 2] = luma;
        data[index + 3] = 255;
      }
    }
    return data;
  };

  it('is zero on a flat buffer and large on detail', () => {
    expect(measureEdgeEnergy(rgba(16, 16, () => 90), 16, 16)).toBe(0);
    expect(
      measureEdgeEnergy(rgba(16, 16, (x) => (x % 2 === 0 ? 0 : 255)), 16, 16)
    ).toBeGreaterThan(50);
  });

  it('clamps a region to the canvas and drops one outside it', () => {
    expect(clampRegion({ x: -4, y: 8, w: 20, h: 30 }, { width: 100, height: 100 })).toEqual({
      x: 0,
      y: 8,
      w: 16,
      h: 30,
    });
    expect(
      clampRegion({ x: 200, y: 200, w: 10, h: 10 }, { width: 100, height: 100 })
    ).toBeNull();
  });
});


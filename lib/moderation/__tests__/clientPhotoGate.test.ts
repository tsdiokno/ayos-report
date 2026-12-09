import { describe, expect, it } from 'vitest';
import { evaluateHeuristicTier } from '@/lib/moderation/image/clientGate';
import {
  evaluateFrameHeuristics,
  laplacianVarianceFromLuma,
  parseFrameHeuristics,
} from '@/lib/moderation/image/clientGate/heuristics';
import {
  CLIENT_GATE_CLASS_FAMILIES,
  evaluateClassifierScores,
  isDocumentOrScreenClass,
  softmax,
  toNormalizedNchw,
  topKProbabilities,
} from '@/lib/moderation/image/clientGate/imageNet';
import { mapStatusToRejection } from '@/lib/moderation/image/rejectionMessages';
import { CLIENT_GATE_INPUT_MEAN, CLIENT_GATE_INPUT_STD } from '@/lib/constants';

/** `size x size` RGBA sample produced by `fill(x, y)`. */
function makeRgba(size: number, fill: (x: number, y: number) => [number, number, number]) {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b] = fill(x, y);
      const offset = (y * size + x) * 4;
      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}

describe('client photo gate — classifier decode', () => {
  it('softmax normalizes to a distribution and keeps the ranking', () => {
    const probabilities = softmax([1, 2, 3]);
    const total = probabilities.reduce((sum, value) => sum + value, 0);
    expect(total).toBeCloseTo(1, 6);
    expect(probabilities[2]).toBeGreaterThan(probabilities[1]);
    expect(probabilities[1]).toBeGreaterThan(probabilities[0]);
  });

  it('top-K returns the highest classes in descending order', () => {
    const probabilities = new Float32Array(1000);
    probabilities[916] = 0.5;
    probabilities[920] = 0.3;
    probabilities[12] = 0.1;
    const top = topKProbabilities(probabilities, 3);
    expect(top.map((entry) => entry.index)).toEqual([916, 920, 12]);
    expect(top[0]?.probability).toBeCloseTo(0.5, 6);
  });

  it('rejects a confident document/screen frame through the shared rejection mapper', () => {
    const decision = evaluateClassifierScores([{ index: 916, probability: 0.94 }]);
    expect(decision.status).toBe('meme_or_screenshot');
    expect(decision.blocked?.index).toBe(916);

    const status = decision.status;
    expect(status).not.toBeNull();
    if (!status) return;
    const rejection = mapStatusToRejection(status);
    expect(rejection.ok).toBe(false);
    if (!rejection.ok) expect(rejection.code).toBe('OFF_TOPIC_SELFIE_OR_MEME');
  });

  it('passes below the confidence floor', () => {
    expect(evaluateClassifierScores([{ index: 916, probability: 0.7 }]).status).toBeNull();
  });

  it('passes when a street class is present above the context margin', () => {
    const decision = evaluateClassifierScores([
      { index: 916, probability: 0.95 },
      { index: 920, probability: 0.06 },
    ]);
    expect(decision.status).toBeNull();
    expect(decision.context?.index).toBe(920);
  });

  it('passes a confident non-document class (a street photo is never allow-listed)', () => {
    expect(evaluateClassifierScores([{ index: 859, probability: 0.99 }]).status).toBeNull();
  });

  it('pins the verified class families', () => {
    expect(CLIENT_GATE_CLASS_FAMILIES.documentOrScreen).toHaveLength(23);
    expect(CLIENT_GATE_CLASS_FAMILIES.streetContext).toHaveLength(11);
    // Verified against validated/vision/classification/synset.txt: 916 web site, 922 menu,
    // 920 traffic light, 733 pole.
    expect(isDocumentOrScreenClass(916)).toBe(true);
    expect(isDocumentOrScreenClass(922)).toBe(true);
    expect(isDocumentOrScreenClass(920)).toBe(false);
    expect(isDocumentOrScreenClass(733)).toBe(false);
  });

  it('normalizes with the model card mean/std', () => {
    const nchw = toNormalizedNchw(new Uint8ClampedArray([255, 0, 0, 255]), 1, CLIENT_GATE_INPUT_MEAN, CLIENT_GATE_INPUT_STD);
    expect(nchw[0]).toBeCloseTo((1 - 0.485) / 0.229, 5);
    expect(nchw[1]).toBeCloseTo((0 - 0.456) / 0.224, 5);
    expect(nchw[2]).toBeCloseTo((0 - 0.406) / 0.225, 5);
  });
});

describe('client photo gate — frame heuristics', () => {
  it('measures no detail on a flat frame and a lot on a textured one', () => {
    const flat = parseFrameHeuristics(makeRgba(96, () => [128, 128, 128]), 96);
    expect(flat.laplacianVariance).toBeCloseTo(0, 6);
    expect(flat.whiteFraction).toBe(0);

    const checker = parseFrameHeuristics(
      makeRgba(96, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0] : [255, 255, 255])),
      96
    );
    expect(checker.laplacianVariance).toBeGreaterThan(1000);
    expect(checker.whiteFraction).toBeGreaterThan(0.4);
  });

  it('blocks an extreme-blur frame and passes a detailed one', () => {
    const blurred = evaluateFrameHeuristics({
      laplacianVariance: 0.5,
      whiteFraction: 0.1,
      meanLuminance: 96,
    });
    expect(blurred.ok).toBe(false);
    if (!blurred.ok) {
      expect(blurred.code).toBe('BLANK_OR_DUMMY_IMAGE');
      // The copy must not trip the validation keyword map, or the blur sentence is replaced.
      expect(blurred.message.toLowerCase()).not.toContain('blank');
      expect(blurred.message.toLowerCase()).not.toContain('solid');
    }

    expect(
      evaluateFrameHeuristics({ laplacianVariance: 180, whiteFraction: 0.1, meanLuminance: 96 }).ok
    ).toBe(true);
    expect(
      evaluateFrameHeuristics({ laplacianVariance: 400, whiteFraction: 0.02, meanLuminance: 96 }).ok
    ).toBe(true);
  });

  it('stands down on a near-white frame: the blank check owns that verdict and its copy', () => {
    expect(
      evaluateFrameHeuristics({ laplacianVariance: 0, whiteFraction: 0.95, meanLuminance: 250 }).ok
    ).toBe(true);
  });

  it('is revertible through its option, and fails open without a sample', () => {
    expect(
      evaluateFrameHeuristics(
        { laplacianVariance: 0, whiteFraction: 0, meanLuminance: 10 },
        { blurBlock: false }
      ).ok
    ).toBe(true);
    // Too small a grid cannot be measured, so it must never block.
    expect(laplacianVarianceFromLuma(new Float64Array([0, 255]), 2)).toBe(
      Number.POSITIVE_INFINITY
    );
    // No usable sample (this environment has no canvas): the tier reports "no sample" and must
    // never reject.
    expect(evaluateHeuristicTier({} as unknown as CanvasImageSource).rejection).toBeNull();
  });
});

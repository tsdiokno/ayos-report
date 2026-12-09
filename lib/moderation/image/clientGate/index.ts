/**
 * The client-side photo cost gate: the one place that decides whether a staged photo may reach
 * Stage 2 (R2 presign + PUT + `451` probe) and Stage 3 (the paid vision call).
 *
 * Why it exists: `hooks/useUploadReportForm.ts › runStage2AndAnalysis` spends storage and tokens
 * *before* the server's relevance verdict comes back, so a junk upload is expensive in a way no
 * server-side check can prevent. This stage is the only rejection point that saves that money.
 *
 * **It is not CLIP and must never become CLIP.** The retired stage downloaded a ~153 MB
 * transformers graph — including a 64.5 MB text encoder for four constant prompt strings — on
 * every phone, timed out on mobile networks and failed open, so it protected nothing while
 * costing bandwidth. Its replacement is two tiers behind this seam:
 *   T0 `heuristics.ts`  zero download. Extreme blur (plus, via `canvasBlankCheck.ts`, dark/solid).
 *   T1 `imageNet.ts`    one 3.5 MB ImageNet int8 head on the ONNX Runtime the blur step already
 *                       downloaded. Rejects only documents/screens, at high confidence.
 *
 * Failure mode on every path is `pass`/`skipped`, recorded in one `[gate]` ledger line. A gate
 * that cannot run must never stop a citizen from reporting a broken streetlight, and it must
 * never be mistaken for a safety check: explicit content stays the server's verdict.
 */
import type { PhotoContainerFormat } from '@/lib/photoCaptureMeta';
import { mapStatusToRejection } from '@/lib/moderation/image/rejectionMessages';
import type { GatekeeperResult } from '@/lib/moderation/types';
import { evaluateFrameHeuristics, type FrameHeuristics } from './heuristics';
import type { ClassifierDecision } from './imageNet';
import { classifyGateFrame, ensureClientGateReady, isClientGateModelEnabled, sampleGateFrame } from './session';

export type { FrameHeuristics } from './heuristics';
export type { ClassifierDecision } from './imageNet';
export {
  ensureClientGateReady,
  isClientGateModelEnabled,
  warmClientGate,
} from './session';

/** A rejection produced by the gate; the same shape every other moderator returns. */
export type ClientGateRejection = Extract<GatekeeperResult, { ok: false }>;

/** Why the gate blocked. `blur` is tier T0; the rest come from the classifier. */
type ClientGateRejectReason = 'blur' | 'meme_or_screenshot';

/** Why the gate did not run. Recorded, never silent, and never a block. */
type ClientGateSkipReason = 'cold' | 'model';

export interface ClientGateFrame {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export type ClientGateVerdict =
  | { verdict: 'pass'; metrics: FrameHeuristics | null; decision: ClassifierDecision | null }
  | {
      verdict: 'reject';
      reason: ClientGateRejectReason;
      rejection: ClientGateRejection;
      metrics: FrameHeuristics | null;
      decision: ClassifierDecision | null;
    }
  | {
      verdict: 'skipped';
      reason: ClientGateSkipReason;
      metrics: FrameHeuristics | null;
      decision: null;
    };

/**
 * Tier T0, evaluated at stage 1a on the shared working canvas (before redaction, so a blurred
 * face cannot lower the sharpness measure of an otherwise sharp photo).
 *
 * `metrics === null` means the sample could not be taken; the caller must not treat that as a
 * rejection. `rejection === null` means the frame passed the heuristic tier.
 */
export function evaluateHeuristicTier(source: CanvasImageSource): {
  metrics: FrameHeuristics | null;
  rejection: ClientGateRejection | null;
} {
  const metrics = sampleGateFrame(source);
  if (!metrics) return { metrics: null, rejection: null };
  const result = evaluateFrameHeuristics(metrics);
  return { metrics, rejection: result.ok ? null : result };
}

/**
 * Tier T1, evaluated at stage 1c on the redacted canvas — the exact pixels that would leave the
 * device. Never throws; `skipped` carries the reason for the ledger line.
 */
export async function runClientPhotoGate(
  frame: ClientGateFrame,
  metrics: FrameHeuristics | null
): Promise<ClientGateVerdict> {
  if (!isClientGateModelEnabled()) {
    // Tier T0 already passed at stage 1a; this mode simply has no second opinion to offer.
    return { verdict: 'pass', metrics, decision: null };
  }

  // `0` = report the warm-up state without waiting: the caller owns the citizen's wait.
  if (!(await ensureClientGateReady(0))) {
    return { verdict: 'skipped', reason: 'cold', metrics, decision: null };
  }

  const decision = await classifyGateFrame(frame);
  if (!decision) return { verdict: 'skipped', reason: 'model', metrics, decision: null };
  if (!decision.status) return { verdict: 'pass', metrics, decision };

  return {
    verdict: 'reject',
    reason: 'meme_or_screenshot',
    // One rejection mapper for the whole app: codes and copy come from the vision taxonomy, so a
    // locally rejected photo reads exactly like a server-rejected one.
    rejection: mapStatusToRejection(decision.status),
    metrics,
    decision,
  };
}

export interface ClientGateLogInput {
  verdict: ClientGateVerdict['verdict'];
  reason?: ClientGateRejectReason | ClientGateSkipReason;
  metrics: FrameHeuristics | null;
  decision?: ClassifierDecision | null;
  /** Wall clock for this photo's gate work, in ms. */
  ms: number;
  context: {
    container: PhotoContainerFormat;
    hasCameraExif: boolean;
    aspectRatio: number;
  };
}

function round(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : 'n/a';
}

/**
 * The one `[gate]` ledger line per photo. Raw statistics are included on purpose: the blur floor
 * and the confidence threshold are calibrated from these numbers on real devices, not guessed.
 * Allow-listed facts only — no handle, no GPS, no bytes, no data URL.
 */
export function logClientGate(input: ClientGateLogInput): void {
  const { metrics, decision, context } = input;
  const parts = [
    `mode=${isClientGateModelEnabled() ? 'model' : 'heuristics'}`,
    `verdict=${input.verdict}`,
  ];
  if (input.reason) parts.push(`reason=${input.reason}`);
  if (decision?.blocked) {
    parts.push(`class=${decision.blocked.index}:${round(decision.blocked.probability, 2)}`);
  } else if (decision?.top) {
    parts.push(`top=${decision.top.index}:${round(decision.top.probability, 2)}`);
  }
  if (decision?.context) {
    parts.push(`ctx=${decision.context.index}:${round(decision.context.probability, 2)}`);
  }
  if (metrics) {
    parts.push(
      `blurVar=${round(metrics.laplacianVariance)}`,
      `white=${round(metrics.whiteFraction, 2)}`,
      `mean=${round(metrics.meanLuminance)}`
    );
  }
  parts.push(
    `aspect=${round(context.aspectRatio, 2)}`,
    `png=${context.container === 'png' ? 1 : 0}`,
    `exif=${context.hasCameraExif ? 1 : 0}`,
    `ms=${Math.round(input.ms)}`
  );
  console.info(`[gate] ${parts.join(' ')}`);
}

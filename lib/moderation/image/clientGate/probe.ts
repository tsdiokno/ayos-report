/**
 * Dev-only calibration harness for the client gate.
 *
 * Two questions it answers that no unit test can: does this Int8 export actually load on
 * `onnxruntime-web`'s single-threaded wasm build, and what does it predict on the real photos
 * citizens upload from this phone? Open DevTools, run `await __ayosGateProbe(file)` with a picked
 * `File`, and read the top class, the street-context class and the heuristic statistics.
 *
 * Never part of a production bundle: the caller imports it behind `NODE_ENV !== 'production'`, so
 * the chunk and the `window` binding are dropped from the built app.
 */
import { CLASSIFIER_PROBE_ENABLED, CLIENT_GATE_COLD_READY_WAIT_MS } from '@/lib/constants';
import { evaluateHeuristicTier } from './index';
import { classifyGateFrame, ensureClientGateReady } from './session';
import type { ClassifierDecision, FrameHeuristics } from './index';

interface ClientGateProbeResult {
  heuristics: FrameHeuristics | null;
  heuristicRejection: string | null;
  decision: ClassifierDecision | null;
  source: { width: number; height: number };
}

/** Decodes one local file, runs both tiers, and prints the verdict plus its inputs. */
async function probeClientGate(file: File): Promise<ClientGateProbeResult | null> {
  if (!CLASSIFIER_PROBE_ENABLED) return null;
  await ensureClientGateReady(CLIENT_GATE_COLD_READY_WAIT_MS);

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Probe could not decode this file'));
      element.src = objectUrl;
    });

    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const tier = evaluateHeuristicTier(image);
    const decision = await classifyGateFrame({ image, width, height });

    const result: ClientGateProbeResult = {
      heuristics: tier.metrics,
      heuristicRejection: tier.rejection?.code ?? null,
      decision,
      source: { width, height },
    };
    console.info('[gate][probe]', result);
    return result;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface GateProbeWindow extends Window {
  __ayosGateProbe?: (file: File) => Promise<ClientGateProbeResult | null>;
}

/** Exposes the probe on `window` in dev only, so it is one line away in the console. */
export function installClientGateProbe(): void {
  if (!CLASSIFIER_PROBE_ENABLED || typeof window === 'undefined') return;
  (window as GateProbeWindow).__ayosGateProbe = probeClientGate;
}

/**
 * Support-facing failure manifest: the one owner of what a citizen copies when a photo step or a
 * submission fails.
 *
 * Two surfaces read from this module and nowhere else:
 * - `buildFailureReference` → the single line under the photo preview (or under the form-level
 *   message), e.g. `UPLOAD · presign HTTP 404`. It is a *derived* label: the pipeline step id and
 *   the stage id are the codebase-search keys an agent can `rg` for, so no second numbering scheme
 *   (`IMG.04.BLUR_504`) is invented here.
 * - `buildFailureManifest` → the clipboard payload, built only when the citizen taps copy, and
 *   formatted as XML-tagged Markdown so a coding agent can parse the identity/timing/artifact
 *   facts without reading prose.
 *
 * Why XML and not JSON: the tags carry the meaning (identity vs. trace vs. boundary), so a model
 * can jump straight to `stage2_security` / `upload` instead of guessing which field is the cause.
 *
 * Allow-list, not redaction (durable invariant): a manifest never carries the device handle or id,
 * GPS coordinates, R2 keys, `csamProbeToken` / `photoClearanceToken` / `draftDeleteToken`, the
 * photo bytes or data URL, or the moderated text. Only stage outcomes, durations, byte counts and
 * engine flags leave the device — a copied report must never widen what the citizen already shared.
 * The flags are the closed set in `FailureRuntimeFacts` (ONNX Runtime version, served wasm
 * filename, session ladder step, SIMD/cross-origin isolation, `deviceMemory`); never a user agent,
 * never a device model, never anything that identifies a person. The `build` attribute on
 * `<environment>` is the public commit short-SHA (`lib/buildInfo.ts`): a version label, which is
 * what lets a report name the code that produced it.
 *
 * There is deliberately no decoy masking: a terminal safety block never reaches this module (it
 * replaces the modal body with `TerminalBlockCard`, which has no copy line), and the non-terminal
 * verdicts masking could hide are already on screen, so a decoy would only turn a real bug report
 * into a false one.
 */
import { APP_NAME } from './brand';
import { BUILD_ID } from './buildInfo';
import { FAILURE_MANIFEST_MAX_TRACE_ENTRIES, FAILURE_REFERENCE_MAX_CHARS } from './constants';
import { detectClientPlatform } from './installPlatform';
import type { ModerationErrorCode } from './moderation/types';
import { PHOTO_STEP_COPY, type PhotoOverlayRemedy, type PhotoPipelineStep } from './photoCheckPhase';
import type { ValidationGateStage } from './uploadFormHelpers';

export type FailureSurface = 'report_upload' | 'fix_proof';

/** How the citizen gets past this failure; inherited from the visible step, never re-declared. */
type FailureRemedy = PhotoOverlayRemedy;

/** One step that ran (or did not) before the failure. `skipped` is a fact, not a hidden `ok`. */
export interface FailureTraceEntry {
  step: string;
  outcome: 'ok' | 'fail' | 'skipped';
  durationMs?: number;
  /** Short, non-sensitive fact about the step (container, bytes, verdict). */
  detail?: string;
}

/** Byte-level facts about the photo; counts only, never the bytes themselves. */
export interface FailureArtifactFacts {
  container?: string;
  originalBytes?: number;
  processedBytes?: number;
}

/** What the photo pipeline measured while the selection was running. */
export interface FailureDiagnostics {
  /** Wall clock at the pick, so `duration_ms` is the citizen's real wait. */
  startedAtMs: number | null;
  trace: readonly FailureTraceEntry[];
  artifact: FailureArtifactFacts;
}

/**
 * Engine facts for a device-side failure: closed flags only.
 *
 * Deliberately declared here rather than imported from the redaction module: this file is the
 * serializer, and it must not drag a wasm runtime into every bundle that renders a reference line.
 * The producer's shape is structurally compatible.
 */
export interface FailureRuntimeFacts {
  /** ONNX Runtime version in use. */
  ort: string;
  /** The wasm binary the runtime was pointed at (basename only). */
  wasm: string;
  /** 1-based session ladder step that produced the live session. */
  session?: number;
  /** `ok`, or the closed cause that stopped the ladder (`create:*` / `warmup:*`). */
  warmup?: string;
  simd: boolean;
  crossOriginIsolated: boolean;
  /** `navigator.deviceMemory` in GB, when the engine exposes it. */
  deviceMemory?: number;
}

/** Everything a rendered reference line and a copied manifest need. */
export interface FailureFacts {
  surface: FailureSurface;
  stage: ValidationGateStage;
  /** Human stage label, for the pasted report only — it is no longer an on-screen eyebrow. */
  stageLabel?: string;
  /** Visible pipeline step, when the failure belongs to one. */
  step?: PhotoPipelineStep;
  code?: ModerationErrorCode | 'CLIENT_PIPELINE';
  /** The existing `technicalDetail` string: what actually went wrong. */
  detail: string;
  occurredAt: string;
  durationMs?: number;
  artifact?: FailureArtifactFacts;
  trace?: readonly FailureTraceEntry[];
  /**
   * True when the photo was **uploaded anyway** after the step was skipped (the `best_effort`
   * advisory). The manifest still carries the failure facts, but it must not claim the run was
   * blocked: an earlier version serialized this case with the failure title plus a synthetic
   * `step -> FAIL` row, so a degraded photo read as a stopped upload — the report contradicted
   * its own trace and sent three separate diagnoses at a block that never happened.
   */
  continued?: boolean;
  /** Engine flags for a client-side inference failure (no PII, no user agent). */
  runtime?: FailureRuntimeFacts;
  /** Test seam; production always reads the live environment. */
  environment?: FailureEnvironment;
}

interface FailureEnvironment {
  os: string;
  browser: string;
  network?: string;
  saveData?: boolean;
  /** Public commit short-SHA of the build that produced the report (`lib/buildInfo.ts`). */
  build?: string;
  displayMode?: string;
}

const SURFACE_TITLES: Record<FailureSurface, string> = {
  report_upload: 'Photo upload failure',
  fix_proof: 'Fix proof failure',
};

/**
 * Titles for a *degraded* run: the step was skipped and the photo continued anyway. Separate from
 * `SURFACE_TITLES` because "failure" is the one word this case must not use — the upload did not
 * fail, and a report that says it did is what turns one device limitation into a phantom outage.
 */
const CONTINUED_TITLES: Record<FailureSurface, string> = {
  report_upload: 'Photo upload continued with a skipped step',
  fix_proof: 'Fix proof continued with a skipped step',
};

/**
 * Where the failure sits, in the terms a maintainer debugs with. Keyed by the stage union, so a new
 * stage fails the typecheck here instead of shipping an unhinted manifest.
 */
const FAILURE_BOUNDARY_HINTS: Record<ValidationGateStage, string> = {
  stage1_quality:
    'Client photo validation (picker hand-off, EXIF read, HEIC probe, single decode, blank check). No network call was made and nothing was uploaded, so this is a file/browser problem.',
  stage1_compress:
    'Client WebP encode. Every ladder step missed the upload budget, so no bytes were sent; the file itself is the cause.',
  stage1_redaction:
    'On-device face/plate blur (ONNX Runtime session + YuNet detector). Nothing is decided on the worker here: the trace shows whether the step halted the waterfall before compression (no pixels left the device) or the photo continued unblurred under the best-effort policy.',
  stage1_relevance:
    'On-device content gate (lib/moderation/image/clientGate): frame heuristics plus, in model mode, the ImageNet int8 head on the shared ONNX Runtime. It rejected before stage 2, so neither R2 nor the vision call was paid for; this is a relevance verdict, not a transport or safety failure.',
  stage2_security:
    'Stage 2 boundary: /api/uploads/presign then the direct R2 PUT (plus the optional 451 CSAM cache probe). Compression already succeeded, so look at presign/R2 rather than at the client canvas.',
  stage3_ai:
    'Stage 3 boundary: the combined vision call at /api/gemini/analyze-photo and its server ladder (buildVisionSteps / withUpstreamDeadline). The R2 draft exists; a retry re-runs only this call.',
  stage3_relevance:
    'Content verdict returned by the same combined vision call (spam / selfie / meme / blank). This is not a transport failure, so the remedy is a different photo.',
  pre_submit_location:
    'Client pre-submit gate before any write: the map pin must be inside the Philippines.',
  pre_submit_text:
    'Client text moderation (lib/moderation/text) before any write; nothing reached the server.',
  pre_submit_turnstile:
    'Human-verification gate (Turnstile exchanged for a device-bound verify_session).',
  pre_submit_capacity:
    'Spike/capacity gate (lib/spikeProtection.ts and the system_config limits row): the write was refused on purpose.',
  server_submit:
    'Server submission route (writeGuard → moderation → persistence). The request reached the Worker and was answered with a non-2xx status; the transport accepted the client payload.',
};

/** Bound on the pasted detail string; the reference line is bounded separately. */
const MAX_DETAIL_CHARS = 200;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDetail(detail: string | undefined): string {
  return (detail || '').replace(/\s+/g, ' ').trim().slice(0, MAX_DETAIL_CHARS);
}

function readEnvironment(): FailureEnvironment {
  const { os, browser } = detectClientPlatform();
  // Which code produced this report. Without it a manifest from an undeployed fix and one from the
  // bug it fixes are indistinguishable, which is a whole debugging round trip per report.
  const build = BUILD_ID;
  const environment: FailureEnvironment = { os, browser, build };
  if (typeof navigator === 'undefined') return environment;

  const connection = (
    navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }
  ).connection;
  if (connection?.effectiveType) environment.network = connection.effectiveType;
  if (typeof connection?.saveData === 'boolean') environment.saveData = connection.saveData;

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    environment.displayMode = window.matchMedia('(display-mode: standalone)').matches
      ? 'standalone'
      : 'browser';
  }
  return environment;
}

/**
 * Assembles the facts for one failure, or `null` when there is nothing to report (a rejection whose
 * copy already says everything). Kept here so both form hooks store the same shape.
 */
export function createFailureFacts(params: {
  surface: FailureSurface;
  stage: ValidationGateStage;
  stageLabel?: string;
  code?: ModerationErrorCode | 'CLIENT_PIPELINE';
  detail?: string;
  step?: PhotoPipelineStep;
  diagnostics?: FailureDiagnostics;
  occurredAt?: string;
  continued?: boolean;
  runtime?: FailureRuntimeFacts;
  /** Test seam; production always reads the live environment. */
  environment?: FailureEnvironment;
}): FailureFacts | null {
  const detail = normalizeDetail(params.detail);
  if (!detail) return null;

  const { diagnostics, step } = params;
  const trace = diagnostics ? [...diagnostics.trace] : [];
  // The failing step belongs in the trace even when the pipeline never reached it (Stage 2/3 run
  // outside it) — but never twice, and never as `fail` when the pipeline already recorded a
  // `skipped` row for it. That row is the fact; rewriting it as a failure is what made a
  // best-effort advisory read as a blocked upload.
  if (step && !trace.some((entry) => entry.step === step)) {
    trace.push({ step, outcome: 'fail' });
  }

  const durationMs =
    step && diagnostics?.startedAtMs
      ? Math.max(0, Date.now() - diagnostics.startedAtMs)
      : undefined;

  return {
    surface: params.surface,
    stage: params.stage,
    stageLabel: params.stageLabel,
    step,
    code: params.code,
    detail,
    occurredAt: params.occurredAt || new Date().toISOString(),
    durationMs,
    artifact: diagnostics?.artifact,
    trace: trace.length > 0 ? trace : undefined,
    continued: params.continued,
    runtime: params.runtime,
    environment: params.environment,
  };
}

/** The one visible line. Empty when there is no diagnostic, so the line never renders alone. */
export function buildFailureReference(facts: FailureFacts | null | undefined): string {
  const detail = normalizeDetail(facts?.detail);
  if (!facts || !detail) return '';
  const identity = (facts.step || facts.stage).toUpperCase();
  const line = `${identity} · ${detail}`;
  return line.length > FAILURE_REFERENCE_MAX_CHARS
    ? `${line.slice(0, FAILURE_REFERENCE_MAX_CHARS - 1)}…`
    : line;
}

function formatTraceLine(entry: FailureTraceEntry, index: number): string {
  const parts: string[] = [];
  if (typeof entry.durationMs === 'number') {
    parts.push(`${Math.max(0, Math.round(entry.durationMs))}ms`);
  }
  if (entry.detail) parts.push(entry.detail);
  const suffix = parts.length > 0 ? ` (${parts.join('; ')})` : '';
  return `    ${String(index + 1).padStart(2, '0')}:${entry.step} -> ${entry.outcome.toUpperCase()}${suffix}`;
}

/** The clipboard payload. Returns '' when the facts carry no diagnostic. */
export function buildFailureManifest(facts: FailureFacts | null | undefined): string {
  const detail = normalizeDetail(facts?.detail);
  if (!facts || !detail) return '';

  const environment = facts.environment ?? readEnvironment();
  const remedy: FailureRemedy | undefined = facts.step
    ? PHOTO_STEP_COPY[facts.step].remedy
    : undefined;

  const identityAttrs = [
    `surface="${facts.surface}"`,
    `stage="${facts.stage}"`,
    facts.stageLabel ? `stage_label="${escapeXml(facts.stageLabel)}"` : null,
    facts.step ? `step="${facts.step}"` : null,
    facts.code ? `code="${escapeXml(facts.code)}"` : null,
    remedy ? `remedy="${remedy}"` : null,
    // The photo was uploaded anyway: the one attribute that stops a reader treating this as a
    // block, because the failure title alone cannot say that the run continued.
    facts.continued ? 'continued="true"' : null,
  ].filter(Boolean);

  const timingAttrs = [
    `occurred_at="${escapeXml(facts.occurredAt)}"`,
    typeof facts.durationMs === 'number'
      ? `duration_ms="${Math.max(0, Math.round(facts.durationMs))}"`
      : null,
  ].filter(Boolean);

  const artifact = facts.artifact;
  const artifactAttrs = artifact
    ? [
        artifact.container ? `container="${escapeXml(artifact.container)}"` : null,
        typeof artifact.originalBytes === 'number'
          ? `original_bytes="${Math.round(artifact.originalBytes)}"`
          : null,
        typeof artifact.processedBytes === 'number'
          ? `processed_bytes="${Math.round(artifact.processedBytes)}"`
          : null,
      ].filter(Boolean)
    : [];

  const environmentAttrs = [
    `os="${escapeXml(environment.os)}"`,
    `browser="${escapeXml(environment.browser)}"`,
    environment.network ? `network="${escapeXml(environment.network)}"` : null,
    typeof environment.saveData === 'boolean' ? `save_data="${environment.saveData}"` : null,
    environment.displayMode ? `display_mode="${escapeXml(environment.displayMode)}"` : null,
    environment.build ? `build="${escapeXml(environment.build)}"` : null,
  ].filter(Boolean);

  const trace = (facts.trace ?? []).slice(0, FAILURE_MANIFEST_MAX_TRACE_ENTRIES);

  const runtime = facts.runtime;
  const runtimeAttrs = runtime
    ? [
        `ort="${escapeXml(runtime.ort)}"`,
        `wasm="${escapeXml(runtime.wasm)}"`,
        typeof runtime.session === 'number' ? `session="${runtime.session}"` : null,
        runtime.warmup ? `warmup="${escapeXml(runtime.warmup)}"` : null,
        `simd="${runtime.simd}"`,
        `cross_origin_isolated="${runtime.crossOriginIsolated}"`,
        typeof runtime.deviceMemory === 'number' ? `device_memory="${runtime.deviceMemory}"` : null,
      ].filter(Boolean)
    : [];

  const title = facts.continued
    ? CONTINUED_TITLES[facts.surface]
    : SURFACE_TITLES[facts.surface];
  const boundary = facts.continued
    ? `${FAILURE_BOUNDARY_HINTS[facts.stage]} The photo was uploaded anyway: the trace above shows the steps that completed after this one.`
    : FAILURE_BOUNDARY_HINTS[facts.stage];

  const lines = [
    `### ${APP_NAME} · ${title}`,
    '<error_manifest>',
    `  <identity ${identityAttrs.join(' ')} />`,
    `  <timing ${timingAttrs.join(' ')} />`,
    ...(artifactAttrs.length > 0 ? [`  <artifact ${artifactAttrs.join(' ')} />`] : []),
    `  <environment ${environmentAttrs.join(' ')} />`,
    ...(runtimeAttrs.length > 0 ? [`  <runtime ${runtimeAttrs.join(' ')} />`] : []),
    ...(trace.length > 0
      ? ['  <state_trace>', ...trace.map(formatTraceLine), '  </state_trace>']
      : []),
    `  <suspected_boundary>${escapeXml(boundary)}</suspected_boundary>`,
    `  <detail>${escapeXml(detail)}</detail>`,
    '</error_manifest>',
  ];

  return lines.join('\n');
}

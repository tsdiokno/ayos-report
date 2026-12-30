export const DEFAULT_PH_COORDS = {
  lat: 14.5995,
  lng: 120.9842,
} as const;

// Public Carto key (browser-visible by design, sent as a `key` query parameter on the vector style URL).
const CARTO_API_KEY = (process.env.NEXT_PUBLIC_CARTO_API_KEY || '').trim();
// Empty when no key is configured; the map hook then falls back to OSM raster tiles.
export const CARTO_VECTOR_STYLE_URL = CARTO_API_KEY
  ? `https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json?key=${encodeURIComponent(CARTO_API_KEY)}`
  : '';
export const CARTO_ATTRIBUTION = '© OpenStreetMap contributors © CARTO';
export const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const PROTOMAPS_ATTRIBUTION = 'Protomaps © OpenStreetMap';

// Leaflet zoom ceiling. Every map must pass this explicitly, because
// `leaflet.markercluster` throws "Map has no maxZoom specified" from
// `MarkerClusterGroup.onAdd` when `map.getMaxZoom()` is not finite, and that value only
// comes from an explicit map option or from a zoom-bounded *layer*: the Carto vector
// basemap is an `L.Layer` (MapLibre GL), not an `L.GridLayer`, so it registers none.
export const MAP_MAX_ZOOM = 19;

export const MAP_PIN_COLORS = {
  accent: '#ed8008',
  neutralLight: '#F0EDE5',
  neutralShadow: 'rgba(26,26,24,0.35)',
  outline: '#FFFFFF',
} as const;

// Current-location marker (`createCurrentLocationLayer` in `hooks/useLeafletMap.ts`). The halo
// radius follows the platform's broadcasted accuracy, bounded so a missing reading still draws a
// visible halo and a wild one cannot cover the visible map.
export const CURRENT_LOCATION_HALO_FALLBACK_METERS = 40;
export const CURRENT_LOCATION_HALO_MIN_METERS = 15;
export const CURRENT_LOCATION_HALO_MAX_METERS = 5_000;

// The device marker lives in its own Leaflet pane above the report-pin and cluster pane (600) and
// the tooltip pane (650), below popups (700), so a pin passing over the citizen never hides where
// they are.
export const CURRENT_LOCATION_PANE_Z_INDEX = 680;

// Cooperative map gestures (`hooks/useLeafletMap.ts`). The hint is transient guidance, not a
// standing banner: it appears on the blocked gesture itself and clears on its own.
export const MAP_GESTURE_HINT_VISIBLE_MS = 1500;
// A single finger pans the page, so a blocked map gesture is only named once the touch has clearly
// moved past a tap: a tap stays silent.
export const MAP_GESTURE_TOUCH_PAN_TOLERANCE_PX = 12;

export const IMAGE_UPLOAD_MAX_PX = 1200;
// The upload ceiling is also the single working-canvas ceiling (`lib/photoCanvas.ts`): the
// pipeline decodes the selection once at this size and shares that canvas between the
// redaction step and the compressor, so a 12 MP HEIC costs two decodes instead of three and
// never gets resampled twice. Keeping them one constant is what guarantees that.
export const IMAGE_UPLOAD_QUALITY = 0.75;
// Preferred size; the compressor stops as soon as it fits.
export const IMAGE_UPLOAD_TARGET_BYTES = 110 * 1024;
// Enforced ceiling. Must stay under MAX_PRESIGN_IMAGE_BYTES and leave room for
// the analysis frame inside API_BODY_LIMITS.REPORT_BYTES on the inline path.
export const IMAGE_UPLOAD_HARD_MAX_BYTES = 150 * 1024;
// Scale-major ladder for the stored photo. The tail below 960 px is load-bearing: without it
// the hard ceiling is unreachable for high-entropy frames. A sharpened daylight street photo
// measures ~180-200 KB at 960 px/q0.45 and a 1:1 crop ~143 KB, so a two-step ladder left
// encodeWithinBudget with no smaller fallback and it threw "Could not read or compress this
// image" for exactly the pictures citizens take outdoors. 640 px/q0.45 measures ~85-96 KB on
// those same frames, i.e. inside IMAGE_UPLOAD_TARGET_BYTES, so the ladder always converges
// instead of failing the selection.
export const IMAGE_UPLOAD_SCALE_LADDER = [1200, 960, 768, 640] as const;
export const IMAGE_UPLOAD_QUALITY_LADDER = [0.55, 0.45] as const;
export const MAX_PRESIGN_IMAGE_BYTES = 200 * 1024; // Hard upload cap per image

// Bounded vision-analysis frame (sent to /api/gemini/analyze-photo and reused
// as the moderation frame at submit). Analysis input only: the uploaded photo
// keeps its own IMAGE_UPLOAD_* budget and is the only thing R2 stores or the UI
// displays.
//
// 384 px is a bandwidth + quality choice, not a token one. The 258-token flat band
// (both dimensions <= 384 px; tiles anything larger) is Gemini 2.x tiling behaviour;
// on the Gemini 3/4 vision models actually configured here, image tokens are fixed by
// media_resolution (unspecified/high = 1120, medium = 560, low = 280), independent of
// pixel size. A small frame is still the right default: it is cheaper to upload, decode,
// and reason about, and stays inside the analyze-photo body cap — but capping it does not
// by itself reduce image tokens on 3/4 (see GEMINI_VISION_MEDIA_RESOLUTION).
export const IMAGE_ANALYSIS_MAX_PX = 384;
export const IMAGE_ANALYSIS_TARGET_BYTES = 40 * 1024;
export const IMAGE_ANALYSIS_HARD_MAX_BYTES = 46 * 1024;
// Hard cap on the serialized data URL: keeps the analyze-photo request body
// well under API_BODY_LIMITS.ANALYZE_PHOTO_BYTES.
export const IMAGE_ANALYSIS_MAX_DATA_URL_CHARS = 64 * 1024;
export const IMAGE_ANALYSIS_SCALE_LADDER = [384, 320, 256] as const;
export const IMAGE_ANALYSIS_QUALITY_LADDER = [0.6, 0.45] as const;
// Analysis-frame aspect clamp. Longest-side scaling alone turns a 12:1 panorama into a
// sliver (384x32), which the model can no longer read, so above the trigger the long axis
// is trimmed symmetrically until the frame is 3:1 (12:1 => 384x128). Both axes stay under
// 384 px, so the frame keeps a legible short side at the identical image-token cost (image
// tokens are set by media_resolution, not by the trim): the same photo costs the same tokens
// with or without the trim, and only the analysis frame is cropped (never the stored or
// displayed photo). Nothing at or below the trigger is touched — a tightly cropped
// desktop photo of a long kerb, gutter, or wall is a legitimate report.
export const IMAGE_ANALYSIS_CROP_ABOVE_ASPECT = 4;
export const IMAGE_ANALYSIS_MAX_ASPECT_RATIO = 3;

// HEIC/HEIF pixel decoding (client-only, lazy). EXIF is read without decoding, so this
// only exists so the citizen never converts the file by hand: Safari decodes HEIC
// natively, which means the wasm decoder is fetched only after a native probe fails.
// The caps keep that decode bounded — a 12 MP HEIC needs ~48 MB of RGBA.
export const HEIC_SOURCE_MAX_BYTES = 40 * 1024 * 1024;
export const HEIC_NATIVE_PROBE_TIMEOUT_MS = 8_000;
export const HEIC_DECODE_TIMEOUT_MS = 30_000;
export const HEIC_DECODED_JPEG_QUALITY = 0.92;
export const HEIC_DECODE_FAILED_MESSAGE =
  "We couldn't open this iPhone (HEIC) photo in your browser. Share or save it as JPG, then upload it again.";

// Picker hand-off (`lib/selectionHandoff.ts`). An iOS selection is a cross-process copy from
// Photos, and anything the page does in the `<input type="file">` change task competes with the
// picker sheet's dismissal — which citizens report as "the gallery hangs". Both waits are
// bounded because `requestAnimationFrame` never fires while the page is occluded (iOS keeps it
// hidden during a camera capture), so a bare frame wait could stall the pipeline forever.
export const PICKER_DISMISS_MAX_WAIT_MS = 1_200;
export const PICKER_PAINT_MAX_WAIT_MS = 120;
// Native photo entry (`lib/photoPicker.ts`): the OS sheet is opened before any modal exists.
// A dismissed sheet fires no `change` event on some browsers, so the picker settles empty once
// the page is focused/visible again (bounded grace, long enough for a late `change`) and never
// hangs on a browser that reports neither.
export const PHOTO_PICKER_CANCEL_SETTLE_MS = 600;
export const PHOTO_PICKER_MAX_WAIT_MS = 10 * 60_000;
// Bounded preview rendered from the shared working canvas instead of mounting the raw
// selection. A 12 MP frame is ~48 MB of decoded RGBA; binding the original file to an `<img>`
// the instant the picker closes is one of the full-resolution decodes this removes.
export const IMAGE_PREVIEW_MAX_PX = 720;
export const IMAGE_PREVIEW_QUALITY = 0.6;

// Client-only face/plate redaction (runs between the blank check and compression, so both
// the R2 object and the vision-analysis frame are already redacted).
//
// Models are static assets, never bundled into the Worker script, and are fetched once per
// origin with the immutable cache rule in `public/_headers`. `REDACTION_PLATE_ENABLED` stays
// false until a license-clean plate detector clears the gate in
// `public/models/redaction/README.md`; the plate seams below are already wired, so enabling it
// is a one-line change.
// The exact `onnxruntime-web` build whose wasm pair this deployment serves. One home for that
// fact: `scripts/sync-redaction-assets.mjs` copies the pair out of `node_modules` into
// `public/models/redaction/ort/<version>/` on every dev/build/deploy, and refuses to run when
// this constant disagrees with the installed package. The version sits in the path because
// `public/_headers` serves that subtree as immutable — a bumped runtime must be a new URL.
export const REDACTION_ORT_VERSION = '1.31.0-dev.20260914-8d85527a0';
export const REDACTION_ORT_ASSET_BASE = `/models/redaction/ort/${REDACTION_ORT_VERSION}`;

// fp32 on purpose. The block-quantized (`_int8bq`) export cannot run here at all: its 64
// `DequantizeLinear` nodes carry a `block_size` attribute, and ONNX Runtime's CPU/wasm kernel only
// implements per-tensor QDQ, so a session builds and then refuses every `run()` with
// `block_size must be 0 for per-tensor quantization`. The fp32 file is the same static
// `1x3x640x640` contract (so `mode: 'square'` and the decoder are unchanged) at 227 KB.
export const REDACTION_FACE_MODEL_URL = '/models/redaction/yunet-faces-fp32.onnx';
export const REDACTION_PLATE_MODEL_URL = '/models/redaction/plate-detector-int8.onnx';
export const REDACTION_PLATE_ENABLED = false;
export const REDACTION_STYLE = 'auto' as const;
// Shows in the upload surface while the setup step force-downloads ONNX Runtime and the
// detector weights. Followed by the live byte percentage; the blur starts on its own at 100%.
export const REDACTION_SETUP_MESSAGE =
  'Setting things up for you. This will only take a moment...';
// Ceiling for that whole forced transfer (the wasm runtime alone is ~14 MB). Deliberately
// generous: ~14 MB at 400 kbps is legitimately ~80 s, and the old 60 s cap failed exactly the
// slow clients this pipeline exists for. A dead connection is caught by the stall bound instead.
export const REDACTION_ASSET_TIMEOUT_MS = 300_000;
// Bounds silence, not size: no bytes for this long aborts one asset. This is what makes a broken
// connection fail in seconds while a slow but working one still finishes.
export const REDACTION_ASSET_STALL_MS = 15_000;
// Versioned Cache Storage bucket for the setup assets, so a return visit is a cache read even
// after the browser evicted its HTTP cache. Bump the version to invalidate every client at once.
export const REDACTION_ASSET_CACHE = 'ayos-redaction-assets';
export const REDACTION_ASSET_CACHE_VERSION = 1;
// Keep this much origin quota free; below it the assets persist to the HTTP cache only.
export const REDACTION_ASSET_CACHE_MIN_FREE_BYTES = 40 * 1024 * 1024;
// `best_effort` lets the photo through when this client genuinely cannot blur it (setup failed,
// no canvas) and leans on the citizen notice; `require` blocks the upload instead. The default
// stays `best_effort` until a first-visit preload can guarantee a warm session — flipping this
// one constant must never be the reason a citizen cannot post a report.
export const REDACTION_POLICY = 'best_effort' as const;
// Warm session = `startRedactionPreload()` finished, so this bounds detect + draw only.
export const REDACTION_WARM_BUDGET_MS = 2500;
// Cold session = this page never ran the setup step (a caller bypassed it), so the budget also
// covers the one-time weights fetch. Only the first photo of a visit can pay this.
export const REDACTION_COLD_BUDGET_MS = 8000;
/** Bound on building a detector session from the weights the setup step already downloaded. */
export const REDACTION_MODEL_TIMEOUT_MS = 8000;
// Bound on the one synthetic inference that proves a freshly built session can actually run.
//
// It exists because a session that *builds* is not a session that *runs*: the device that produced
// the `detect_failed` report had a live session whose every `run()` was refused in ~134 ms. Probing
// at build time turns that into a failed load (handled by the existing retry paths) instead of a
// citizen discovering it with a photo in hand, and it separates "this runtime cannot execute this
// model here" from "this photo's tensor is wrong" — the two causes that look identical in a copied
// report. Generous on purpose: it is one 640 px frame, and losing this race is reported as its own
// cause rather than swallowed.
export const REDACTION_WARMUP_TIMEOUT_MS = 4000;
// One detect pass is attempted this many times before the step reports a failure. A wasm
// inference that aborted (the usual iOS answer to memory pressure: `failed to call OrtRun()`)
// usually succeeds on a session rebuilt from the bytes already on the device, and that recovery
// must not cost the citizen a tap. Every attempt shares the same deadline — `REDACTION_*_
// BUDGET_MS * 2` — so a retry can never silently double the step's wait.
export const REDACTION_DETECT_ATTEMPTS = 2;
// Detection frame: the shipped YuNet face export has a STATIC `1x3x640x640` input (its prior
// counts, 6400/1600/400, are exactly (640/stride)^2), so the face pass letterboxes into this exact
// square and this number must stay 640 while that model is the one under
// `REDACTION_FACE_MODEL_URL`. Detection resolution only — the stored photo keeps its own
// IMAGE_UPLOAD_* budget and is the only thing that is uploaded.
export const REDACTION_DETECT_MAX_PX = 640;
// **Coarse-to-fine frame plan.** The detector's frame is 640, but the photo is decoded to
// `IMAGE_UPLOAD_MAX_PX` (1200) and *that* canvas is what gets blurred, uploaded and analysed.
// Feeding the whole canvas into one 640 square throws away ~47% of the linear detail (a 20 px
// face arrives as 10.7 px, below what the model reliably fires on), which is why obvious faces
// went undetected. The plan adds overlapping crops of that SAME already-decoded canvas, so a
// face reaches the detector at ~1:1 — one detector, one decode, one session, no new artifact.
//
// Deliberately not a larger or dynamic-input export: the pinned 2023mar fp32 weights are the
// ones this deployment has verified end to end (session ladder, synthetic warm-up, signed
// attestation). A new artifact would trade a measured recall problem for an unmeasured runtime
// one, on the device least able to absorb it.
//
// The whole-photo pass is always attempted first and never skipped: it owns the guarantee for
// large/close faces (YuNet's usable range tops out around 300 px in-frame, so a native-scale
// crop alone would start missing them), while the crops own the small ones.
export const REDACTION_TILE_ENABLED = true;
// Largest crop grid per axis. `2` => at most 2x2 native crops, i.e. 5 passes including the
// whole-photo one. A 1200 px canvas needs exactly 2.
export const REDACTION_TILE_GRID_MAX = 2;
// 15% per axis, so a face on a seam between two crops is whole in at least one of them.
export const REDACTION_TILE_OVERLAP_RATIO = 0.15;
// A crop is only started while this much of the step's deadline remains, so a slow phone loses
// the last crop (and says so in the ledger line) instead of losing the whole pass.
export const REDACTION_TILE_MIN_BUDGET_MS = 400;
// A Philippine plate is much smaller than a face on a street photo, so the plate pass needs a
// finer frame than the face pass. Static-input detectors receive this as a square letterbox.
export const REDACTION_PLATE_DETECT_MAX_PX = 1024;
// Redaction canvas ceiling before compression re-sizes it; keeps peak RGBA memory bounded.
// An over-budget detect pass draws at IMAGE_UPLOAD_MAX_PX instead of paying this ceiling.
export const REDACTION_DRAW_MAX_PX = 1600;
// Asymmetric on purpose. Redaction is not tracking: a false negative leaks a citizen's face,
// while a false positive costs one blur patch whose size is already floored at
// `REDACTION_FACE_MIN_PX`. YuNet scores `sqrt(sigmoid(cls) * sigmoid(obj))`, a compressed score
// where a partial, profile or distant face routinely lands 0.35-0.55 — so the old 0.6 floor
// discarded real faces before they ever reached the gate.
export const REDACTION_FACE_SCORE_THRESHOLD = 0.45;
// Lower still inside a native crop: a crop covers a fraction of the photo, so the same score is
// a smaller absolute false-positive area, and a crop is where the small faces live.
export const REDACTION_FACE_TILE_SCORE_THRESHOLD = 0.35;
export const REDACTION_PLATE_SCORE_THRESHOLD = 0.4;
// Higher than the tracking default: adjacent faces in a crowd must not suppress each other.
export const REDACTION_FACE_NMS_IOU = 0.45;
export const REDACTION_PLATE_NMS_IOU = 0.45;
// The frame plan produces candidates from every pass, so the cap is per kind after the merge.
export const REDACTION_MAX_BOXES = 64;
// YuNet's box is `exp(dw)*stride` by `exp(dh)*stride`: a wildly non-square one is a texture
// artefact, and the lower score floors above would otherwise let it through.
export const REDACTION_FACE_MIN_ASPECT = 0.5;
export const REDACTION_FACE_MAX_ASPECT = 2;
// Padding is expressed against the detected box, not in pixels, so one value works at every
// resolution: a chin, hairline, or plate edge is covered without swallowing the photo.
export const REDACTION_FACE_PAD_RATIO = 0.3;
export const REDACTION_PLATE_PAD_RATIO = 0.15;
// Floor in source pixels, applied to the redaction canvas: a small/distant detection is still
// fully covered after the upload downscale.
export const REDACTION_FACE_MIN_PX = 24;
export const REDACTION_PLATE_MIN_PX = 18;
// A plate is wide and short (roughly 2:1 to 5:1, motorcycle plates nearer 1.5:1); this rejects
// the long thin text/edge boxes a generic detector also fires on.
export const REDACTION_PLATE_MIN_ASPECT = 1.5;
export const REDACTION_PLATE_MAX_ASPECT = 8;
// **Patch treatment.** A detected region is covered by a downscale/upscale pyramid of its own
// pixels, never by `ctx.filter`. Canvas filters are not Baseline: on an engine where `filter` is an
// ordinary expando the getter echoes the assigned string, so an attribute probe reports "supported"
// while the draw is unfiltered — which is how a face reached R2 as a rescaled, still-readable copy.
// The pyramid is plain `drawImage`, so the treatment behaves the same on every engine.
export const REDACTION_PATCH_FACTOR = 8;
// Floors the pyramid's coarsest level, so even a small box loses its detail.
export const REDACTION_PATCH_MIN_PX = 12;
// Side of the bounded probe used to verify a patch (and to average the flat-fill fallback).
export const REDACTION_PATCH_PROBE_PX = 48;
// A patch is accepted only when its edge energy falls to this fraction of the original. Measured on
// a high-detail 1200 px photo: the retired `ctx.filter` patch left 46% (a 0.42x rescaled
// neighbourhood), the pyramid leaves 5.6% at factor 8.
export const REDACTION_PATCH_MAX_RESIDUAL_RATIO = 0.35;
// Below this, a region has no measurable edge detail and the ratio above is meaningless.
export const REDACTION_PATCH_MIN_EDGE_ENERGY = 1.5;

// Client-only photo cost gate (`lib/moderation/image/clientGate/`): the stage that stops a photo
// the paid pipeline would certainly reject BEFORE Stage 2 (R2 presign + PUT + 451 probe) and
// Stage 3 (the combined vision call) are paid for. Two tiers behind one seam:
//   'heuristics'  zero-download frame statistics only. Ships first and stays the default.
//   'model'       adds one off-the-shelf ImageNet int8 classifier. No text encoder is ever
//                 shipped: the prompt taxonomy of the retired CLIP stage exists as a frozen
//                 blocked-class list, because the prompts never changed per citizen.
// The weights ride the ONNX Runtime wasm pair the blur step already force-downloads, so the
// model tier adds bytes but never a second runtime. Every uncertainty fails open (`skipped`),
// which is recorded in state and in one `[gate]` ledger line — never degraded silently into a
// block, and never treated as a safety verdict (NSFW stays server-side).
export const CLIENT_GATE_MODE: 'heuristics' | 'model' = 'heuristics';
export const CLIENT_GATE_MODEL_URL = '/models/classifier/mobilenetv2-12-int8.onnx';
// Static-input model: a non-square input is a shape error, not a classification miss.
export const CLIENT_GATE_INPUT_PX = 224;
// The model card's preprocessing, quoted verbatim in `public/models/classifier/README.md`:
// RGB in [0,1], then per-channel mean/std. One home; the tensor builder and its test share it.
export const CLIENT_GATE_INPUT_MEAN = [0.485, 0.456, 0.406] as const;
export const CLIENT_GATE_INPUT_STD = [0.229, 0.224, 0.225] as const;
// Heuristic sample grid. 32 px (the blank check's grid) carries no usable high-frequency signal,
// so sharpness needs its own, larger read of the same decoded canvas — never a second decode.
export const CLIENT_GATE_SAMPLE_PX = 96;
// Extreme-blur floor: variance of the 3x3 discrete Laplacian on 0-255 luma, sampled on the grid
// above and divided by pixel count. Deliberately far below anything a real photo measures —
// night streets measure high because sensor noise is high-frequency energy, while a pocket shot,
// a smeared frame or a lens-smudged wall measures ~0. Calibrated from `[gate]` ledger lines on
// real uploads; `CLIENT_GATE_BLUR_BLOCK` is the one-line revert if a floor proves too aggressive.
export const CLIENT_GATE_BLUR_BLOCK = true;
export const CLIENT_GATE_BLUR_MIN_VARIANCE = 2;
// A frame this close to solid white is a screenshot or a blank, and `canvasBlankCheck.ts` owns
// that verdict and its copy: the blur rule stands down instead of duplicating the decision.
export const CLIENT_GATE_WHITE_BLOCK_FRACTION = 0.85;
// Model tier thresholds. Precision first: a false reject is a citizen who cannot report a broken
// streetlight, so a blocked class must win top-1 at or above this probability AND no context
// class (traffic light, street sign, manhole cover, pole, fence, truck, ashcan…) may reach the
// margin. Anything below either bar passes.
export const CLIENT_GATE_REJECT_MIN_CONFIDENCE = 0.9;
export const CLIENT_GATE_CONTEXT_MARGIN = 0.05;
export const CLIENT_GATE_TOP_K = 5;
// Inference bounds. Warm = the weight is already on the device; cold also covers one fetch.
export const CLIENT_GATE_WARM_BUDGET_MS = 1_200;
export const CLIENT_GATE_COLD_BUDGET_MS = 6_000;
// How long the pipeline waits for an in-flight warm-up before it records `skipped`. A cold gate
// must never become the reason a photo waits: fail open, say so in the ledger line.
export const CLIENT_GATE_COLD_READY_WAIT_MS = 1_500;
/** Bound on building the classifier session from bytes the warm-up already downloaded. */
export const CLIENT_GATE_MODEL_TIMEOUT_MS = 8_000;
// Dev-only calibration harness (`clientGate/probe.ts`). Inlined at build time, so the probe chunk
// and its `window` binding are dropped from the production bundle entirely.
export const CLASSIFIER_PROBE_ENABLED = process.env.NODE_ENV !== 'production';

export const ARCHIVE_COMPACT_MAX_PX = 480;
export const ARCHIVE_COMPACT_QUALITY = 0.6;
export const ARCHIVE_COMPACT_AGE_DAYS = 90;

// Client-side share card: one canvas rasterisation per share, never a server request.
// The long side caps at 1440 px so the card stays ~2 MP on a phone (bounded memory and
// encode time) while keeping the photo's native aspect ratio; it is never upscaled.
export const SHARE_CARD_MAX_PX = 1440;
export const SHARE_CARD_MIME = 'image/jpeg';
export const SHARE_CARD_QUALITY = 0.9;
// A share target needs a small file, and a quarantined/lossy fetch must never bloat it.
// The stored photo budget is IMAGE_UPLOAD_HARD_MAX_BYTES, so this only guards a bad fetch.
export const SHARE_CARD_MAX_SOURCE_BYTES = 2 * 1024 * 1024;
// The share sheet must open inside the tap gesture. Fonts are awaited only up to this
// bound, then the card is drawn with the fallback stack instead of stalling the tap.
export const SHARE_CARD_FONT_READY_TIMEOUT_MS = 1_200;
export const SHARE_CARD_IMAGE_TIMEOUT_MS = 8_000;

// --- Automated agency dispatch --------------------------------------------------------------
// The attachment is the same share card at a smaller cap, so a phone pays one bounded encode
// (roughly 100-200 KB) after the report is already stored. The retry cap exists because a
// high-entropy card can exceed the byte ceiling at 1024 px.
export const DISPATCH_CARD_MAX_PX = 1024;
export const DISPATCH_CARD_RETRY_PX = 768;
export const DISPATCH_CARD_MAX_BYTES = 200 * 1024;
export const DISPATCH_CARD_MAX_DATA_URL_CHARS =
  Math.ceil((DISPATCH_CARD_MAX_BYTES * 4) / 3) + 128;
export const DISPATCH_SEND_TIMEOUT_MS = 8_000;
export const DISPATCH_CLIENT_TIMEOUT_MS = 15_000;
// Delivery safety: one ledger claim per report, plus caps on how much one inbox (and the whole
// account) can receive, staying safely under the provider's daily quota.
export const DISPATCH_AGENCY_HOURLY_CAP = 3;
export const DISPATCH_AGENCY_DAILY_CAP = 15;
export const DISPATCH_GLOBAL_DAILY_CAP = 80;
// Ledger rows are the permanent claim record; only the local JSON mirror needs a count bound.
export const DISPATCH_LEDGER_MAX_LOCAL_ENTRIES = 10_000;
// Resend/Svix bounce webhook (`app/api/internal/dispatch-bounce`): bounded body, tight clock
// skew on the signature timestamp, and a local bound for the non-Supabase mirror.
export const DISPATCH_BOUNCE_WEBHOOK_MAX_BYTES = 64 * 1024;
export const DISPATCH_BOUNCE_WEBHOOK_MAX_SKEW_SECONDS = 300;
export const DISPATCH_BOUNCE_LOCAL_MAX_ENTRIES = 2_000;
// Dispatch runs immediately after the create flow; a stale report is never mailed. The only
// caller that passes `allowStale` is the armed weekly routing backfill (`lib/reportRoutingBackfill/`),
// which is bounded by its own cutoff anchor, batch size and the shared ledger claim.
export const DISPATCH_MAX_REPORT_AGE_MS = 60 * 60 * 1000;
// --- Weekly routing backfill (`scripts/backfill-routing.mjs`) --------------------------------
// Everything created before this report existed belongs to the pre-v1 routing backlog; the job
// excludes the anchor itself and never touches a newer submission.
export const ROUTING_BACKFILL_CUTOFF_REPORT_ID = 'ZD2MM7';
// Reports stamped with this version were routed by the consolidated v1 resolver and are never
// selected by the backfill job.
export const ROUTING_VERSION_CURRENT = 'v1';
// One controlled batch per weekly run, safely inside the per-agency hourly/daily mail caps.
export const ROUTING_BACKFILL_BATCH_SIZE = 10;
// `--locations-only` walks the whole pre-anchor backlog; candidate rows are read in pages of this
// size (all reads finish before any write, so the selection predicate stays stable).
export const ROUTING_BACKFILL_PAGE_SIZE = 200;
// The server-side share card is re-encoded at descending JPEG qualities until it fits the
// dispatch attachment ceiling; past these attempts the row is left for the next run.
export const ROUTING_BACKFILL_CARD_QUALITIES = [0.85, 0.75, 0.65] as const;
// Confirmation-milestone follow-ups (`lib/reportDispatch/followupScore.ts`). A new confirmation
// weighs at most `Δt / 180s` against the previous one, and each salted IP-prefix bucket is
// capped so one network cannot carry a report over a milestone. The time floors are measured
// from the report's creation.
export const DISPATCH_FOLLOWUP_VELOCITY_WINDOW_MS = 180_000;
export const DISPATCH_FOLLOWUP_PREFIX_WEIGHT_CAP = 2;
export const DISPATCH_FOLLOWUP_PREFIX_V4_BITS = 24;
export const DISPATCH_FOLLOWUP_PREFIX_V6_BITS = 48;
export const DISPATCH_FOLLOWUP_MILESTONES = [
  { threshold: 5, floorMs: 24 * 60 * 60 * 1000 },
  { threshold: 15, floorMs: 72 * 60 * 60 * 1000 },
  { threshold: 45, floorMs: 7 * 24 * 60 * 60 * 1000 },
] as const;
// Short social-friendly summary; long enough for `#id title — N neighbors confirmed it.`
export const SHARE_TEXT_MAX_CHARS = 180;
export const SHARE_STATUS_RESET_MS = 2_500;
// A card share copies the caption, and the citizen lands in another app while the sheet is open,
// so that confirmation must still be on screen when they come back to read it.
export const SHARE_CAPTION_RESET_MS = 8_000;

export const DEFAULT_SYSTEM_LIMITS = {
  maxDailyReports: 250,
  maxStorageBytes: 8_589_934_592, // 8 GB ceiling safely under 10 GB free tier
  maxReportsPerIp24h: 3,
  forceReadOnly: false,
} as const;

export const DEFAULT_SPIKE_PROTECTION_CONFIG = {
  windowMinutes: 10,
  burstWritesThreshold: 20,
  distinctIpThreshold: 8,
  softDailyRatio: 0.75,
  softStorageRatio: 0.85,
  rejectionWindowThreshold: 15,
} as const;

export const REPORT_DESCRIPTION_MAX_LENGTH = 280;
export const NEAR_ME_RADIUS_KM = 8;

// A select whose real option list reaches this many entries becomes a searchable
// combobox (`components/SearchableSelect.tsx`); anything shorter stays a native
// `<select>`. The `'all'` sentinel is passed separately as `allOption` and never counts.
export const SEARCHABLE_SELECT_THRESHOLD = 10;

export const API_BODY_LIMITS = {
  REPORT_BYTES: 384 * 1024, // 384 KB (single compressed photo + metadata)
  FIX_BYTES: 384 * 1024, // 384 KB
  DISPATCH_BYTES: DISPATCH_CARD_MAX_DATA_URL_CHARS + 8 * 1024, // evidence card + JSON/token overhead
  VERIFY_BYTES: 16 * 1024, // 16 KB
  PRESIGN_BYTES: 8 * 1024, // 8 KB
  // Bounded analysis frame plus JSON/token overhead. Derived from
  // IMAGE_ANALYSIS_MAX_DATA_URL_CHARS so the field cap and body cap cannot drift.
  ANALYZE_PHOTO_BYTES: IMAGE_ANALYSIS_MAX_DATA_URL_CHARS + 24 * 1024,
} as const;

export const API_RATE_LIMITS = {
  CREATE_REPORT: { max: 10, windowMs: 5 * 60_000 },
  FIX_REPORT: { max: 20, windowMs: 60_000 },
  VERIFY_REPORT: { max: 30, windowMs: 60_000 },
  DISPATCH_REPORT: { max: 5, windowMs: 60_000 },
  DISPATCH_BOUNCE_WEBHOOK: { max: 120, windowMs: 60_000 },
  PER_REPORT_BURST: { max: 3, retryAfterSeconds: 1800 },
} as const;

/**
 * Human verification is a durable, device-bound credential rather than a 30-minute
 * session. It slides forward on every `/api/device/session` reconcile.
 */
export const DEVICE_VERIFY_TTL_MS = 30 * 24 * 60 * 60_000;
/** Renew once more than half of the credential's lifetime is spent. */
export const DEVICE_VERIFY_RENEW_WINDOW_MS = DEVICE_VERIFY_TTL_MS / 2;

/**
 * Derived pseudonym handles (`word-nnnnnn`) are the account-less account:
 * a public submitter name that doubles as the recovery handle.
 * Curated so a word can never read as a slur, a real person, an agency, or a place.
 */
export const PSEUDONYM_HANDLE_WORDS = [
  'bayani',
  'kalsada',
  'tulay',
  'ilaw',
  'bantay',
  'gabay',
  'liwanag',
  'sirena',
  'tawid',
  'aklat',
  'hardin',
  'ilog',
  'kalasag',
  'kandila',
  'kubo',
  'luntian',
  'palay',
  'sapa',
  'sinag',
  'ulap',
  'watawat',
  'dilaw',
  'asul',
  'berde',
  'puti',
  'bakal',
  'kahoy',
  'bato',
  'damo',
  'dahon',
  'parola',
  'kalapati',
  'agila',
  'kulisap',
  'langgam',
  'bubuyog',
  'paruparo',
  'alon',
  'agos',
  'batis',
  'bukal',
  'lawa',
  'dagat',
  'langit',
  'tala',
  'buwan',
  'umaga',
  'tanawin',
  'baybay',
  'buhangin',
  'daungan',
  'kalye',
  'eskinita',
  'plaza',
  'palengke',
  'sakayan',
  'tren',
  'dyip',
  'gulong',
  'kaibigan',
  'tugtog',
  'sayaw',
  'tawa',
  'bituin',
] as const;

/** `word-nnnnnn` → the numeric block is a fixed 6-digit, zero-padded group. */
export const PSEUDONYM_HANDLE_NUMBER_MODULO = 1_000_000;
/** Caps for the carried-over session snapshot (`handle_states`). */
export const HANDLE_STATE_MAX_PRESETS = 50;
export const HANDLE_STATE_MAX_ID_SET = 500;

export const TERMINAL_BLOCK_FALLBACK_MESSAGE =
  'This submission cannot be accepted due to safety policy restrictions.';
export const AI_PHOTO_CHECK_UNAVAILABLE_MESSAGE =
  "We couldn't check your photo right now. Please try again in a few minutes.";
// Stage 2 storage failure. R2 is the end storage for photos, so this blocks the
// flow until the upload succeeds rather than silently embedding an inline image.
export const PHOTO_UPLOAD_FAILED_MESSAGE =
  'Photo upload was interrupted. Please retry.';
// Seconds the destructive delete-view confirmation stays disabled before it can be confirmed.
export const DELETE_FILTER_PRESET_COOLDOWN_SECONDS = 5;

// Copied-state confirmation. One value for every "tap to copy" control (`ReportCopyIdButton`, the
// failure reference line), because a second number would drift and read as a stuck state.
export const COPY_CONFIRM_RESET_MS = 2000;
// Visual bound on the failure reference line (`lib/failureManifest.ts`). The row already truncates
// with CSS; this only keeps the built string — and its `title` — from growing without end.
export const FAILURE_REFERENCE_MAX_CHARS = 72;
// Bound on the `<state_trace>` rows in a copied failure manifest: the pasted block stays readable
// (and the clipboard write stays small) even if a future stage starts recording more steps.
export const FAILURE_MANIFEST_MAX_TRACE_ENTRIES = 12;

// Bounded, silent check for a newer deployment (`components/BuildUpdateNotice.tsx`). A document
// that outlived a deploy holds the previous build's chunk names; comparing `BUILD_ID` with
// `/api/health` is what turns "this one view is broken" into a one-tap reload. Throttled per
// session because the answer cannot change faster than a deploy, and raced against a timeout
// because the whole point is to run on a phone that just woke up on a weak network.
export const BUILD_CHECK_TIMEOUT_MS = 4_000;
export const BUILD_CHECK_MIN_INTERVAL_MS = 60_000;

// In-document splash (`components/AppSplash.tsx`). The overlay is server-rendered, so it is on
// screen before any JS runs — which is also why it covers the pre-hydration empty feed (the server
// snapshot of the report store is empty on purpose). These bounds decide how long it may stay.
// `MIN` keeps a warm reload from flashing a logo for two frames; `MAX` is the ceiling once JS is
// alive, because a stalled chunk must never hold the citizen; `FAILSAFE` is a CSS-only timer, so a
// document whose JS never executes still hides the overlay on its own.
export const APP_SPLASH_MIN_VISIBLE_MS = 500;
export const APP_SPLASH_MAX_VISIBLE_MS = 2_500;
export const APP_SPLASH_FADE_MS = 220;
export const APP_SPLASH_FAILSAFE_MS = 6_000;

// Location consent lives in localStorage and an IndexedDB mirror because iOS standalone PWAs
// can lose script-writable localStorage across cold launches. Hydration is bounded so a stalled
// IndexedDB open cannot hold the first consent decision indefinitely.
export const LOCATION_CONSENT_HYDRATION_TIMEOUT_MS = 1_000;

// A stalled `navigator.permissions.query` must not hold the Near Me cold-start decision. A timed-out
// or rejected query is `'unknown'` (never `'blocked'`), so the flow falls through to the consent
// sheet or the one-tap button instead of claiming the browser denied location.
export const GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS = 750;

// The last device fix Near Me resolved (device-local, only with consent — `lib/lastKnownLocation.ts`)
// so the Near Me feed stays usable when the browser will not hand out a fresh position: consent
// recorded but the browser permission is still `prompt`. One day: fresh enough to be the same
// neighborhood, old enough that clearing the filter to re-ask is obvious.
export const LAST_KNOWN_LOCATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Near Me's anchor freshness chip (`components/NearMeAnchorChip.tsx`): the age text re-reads the
// clock on this cadence (text only — it never calls geolocation), and an anchor older than the
// stale bound switches the chip to its warning tone so an old fix is never read as live.
export const NEAR_ME_ANCHOR_TICK_MS = 60_000;
export const NEAR_ME_ANCHOR_STALE_MS = 30 * 60 * 1000;

// One-shot device GPS fix (`requestDevicePosition` in `lib/photoMetadata.ts`). The defaults are the
// photo/pin budget; Near Me passes cheaper options (no high-accuracy GPS), because a neighborhood
// radius is all the feed needs.
export const DEVICE_POSITION_TIMEOUT_MS = 10_000;
export const DEVICE_POSITION_MAX_AGE_MS = 60_000;
export const NEAR_ME_POSITION_TIMEOUT_MS = 9_000;
export const NEAR_ME_POSITION_MAX_AGE_MS = 120_000;

// Pull-to-refresh on the Explore feed (`hooks/usePullToRefresh.ts`): a downward drag on the content
// below the filters re-syncs the feed and, on Near Me, asks for a brand-new device fix in the same
// document (`fresh` → `maximumAge: 0`). The gesture exists so a refresh never needs a page reload,
// which on iOS Safari drops the geolocation grant. `SETTLE` bounds both halves of the refresh;
// `RESULT_HOLD` is how long the settled copy stays before the indicator collapses.
export const PULL_TO_REFRESH_DRAG_START_PX = 8;
export const PULL_TO_REFRESH_THRESHOLD_PX = 64;
export const PULL_TO_REFRESH_MAX_PULL_PX = 96;
export const PULL_TO_REFRESH_DAMPING = 0.5;
export const PULL_TO_REFRESH_SETTLE_TIMEOUT_MS = 8_000;
export const PULL_TO_REFRESH_RESULT_HOLD_MS = 900;
// Reveal height the indicator holds while a refresh runs and while the settled copy ("Updated" /
// "Couldn't refresh") stays on screen for `RESULT_HOLD` before collapsing.
export const PULL_TO_REFRESH_INDICATOR_OFFSET_PX = 40;


// API version passed to the server-side `@google/genai` client. SDK v3 changed the Gemini
// Developer API default from `v1beta` (v2) to `v1`; the app sends beta-surface request fields
// (`thinkingConfig.thinkingLevel`, per-part `mediaResolution`) that v2 defaulted to `v1beta`
// for, so the version is pinned explicitly rather than left to the SDK default.
export const GEMINI_API_VERSION = 'v1beta';
// Server-only Gemini model ID (read only in server modules; never expose via NEXT_PUBLIC_*).
// Override with GEMINI_MODEL in .env.local. Falls back to the previously hardcoded ID.
export const GEMINI_MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';
// Used once when the primary model keeps returning HTTP 503. Override with GEMINI_FALLBACK_MODEL.
export const GEMINI_FALLBACK_MODEL =
  (process.env.GEMINI_FALLBACK_MODEL || '').trim() || 'gemini-3.8-flash';
// Photo-analysis (vision) calls default to the lighter flash model: cheaper, faster,
// and far less likely to time out on mobile uploads. Override with GEMINI_VISION_MODEL
// and GEMINI_VISION_FALLBACK_MODEL.
export const GEMINI_VISION_MODEL =
  (process.env.GEMINI_VISION_MODEL || '').trim() || GEMINI_FALLBACK_MODEL;
// The vision fallback must stay a light, vision-capable model. It defaults to the primary
// vision model (a fresh attempt) and must never default to GEMINI_MODEL: the heavy text
// model is slower and more likely to 503 than the model it is supposed to rescue.
export const GEMINI_VISION_FALLBACK_MODEL =
  (process.env.GEMINI_VISION_FALLBACK_MODEL || '').trim() || GEMINI_VISION_MODEL;

// Optional token cap for the input image (Gemini 4/3 per-content-item `media_resolution`).
// Blank keeps the model default (1120 tokens per image on Gemini 4/3); "medium" caps it at
// 560 and "low" at 280. Opt-in on purpose: a model that rejects the field would turn every
// photo check into a fail-open skip. The 384 px analysis frame already bounds the content.
// Read as a raw string here so this module stays free of the server-only Gemini SDK.
export const GEMINI_VISION_MEDIA_RESOLUTION = (process.env.GEMINI_VISION_MEDIA_RESOLUTION || '')
  .trim()
  .toLowerCase();

// One wall-clock budget for the whole vision ladder (server side), NOT per attempt.
// A Worker HTTP request has no wall-clock limit while the client stays connected (only CPU
// time is capped, and waiting on fetch does not consume it), so this cap exists to bound
// the citizen's spinner, not the runtime. It is deliberately sized so two full slices fit
// WITH the pause between them: a ladder that gives each attempt less than a generation takes
// is what produced most of the 503/504 diagnostics, because we were cancelling healthy
// requests.
export const VISION_TOTAL_BUDGET_MS = 60_000;
// Per-attempt slices: the first on the primary vision model, the rest on the fallback model
// (never a shrinking ladder). The slice is sized from the budget rather than the other way
// round, so one full primary slice + the worst-case jittered backoff + a setup allowance
// still leaves a FULL slice: the fallback model always gets its whole slice, and whether the
// switch happens can never depend on millisecond arithmetic (a 30 s slice + 900 ms pause
// left 29.1 s of the 60 s budget, which the 30 s minimum-attempt floor then refused to
// spend, so a timed-out primary model ended the check with the budget unspent). The third
// slice is budget-gated by `withUpstreamDeadline`: it only starts when
// `VISION_MIN_ATTEMPT_MS` still remains after the first two, so a slow or timed-out pair
// can never launch a doomed third attempt while a fast 503 streak gets an extra try.
export const VISION_STEP_TIMEOUTS_MS = [28_000, 28_000, 28_000] as const;
// Backoff between attempts (jittered by up to 50%). Retrying a 503 in 350ms landed in the
// same overloaded window; 900ms lets one in-flight batch drain first.
export const VISION_ATTEMPT_BACKOFF_MS = 900;
// Worst-case pause the ladder can insert before the next step (the jitter ceiling).
const VISION_ATTEMPT_BACKOFF_MAX_MS = Math.ceil(VISION_ATTEMPT_BACKOFF_MS * 1.5);
// Allowance for the isolate's own work between the deadline starting and the first slice
// existing (client construction, request build): the margin the exact-fit arithmetic above
// did not have. Only an allowance, never a slice.
const VISION_LAUNCH_HEADROOM_MS = 2_000;
// Never start an attempt with less room than a full slice. Two effects: a slice is never
// cut down to a doomed sliver after a slow first try, and a retry of a *timeout* only
// happens when a whole second slice still fits in the remaining budget. Derived from the
// budget instead of restated: 60 000 - 28 000 - 1 350 - 2 000 = 28 650, which is more than
// one full slice, so the fallback slice is always admitted.
export const VISION_MIN_ATTEMPT_MS = Math.min(
  VISION_STEP_TIMEOUTS_MS[0],
  VISION_TOTAL_BUDGET_MS -
    VISION_STEP_TIMEOUTS_MS[0] -
    VISION_ATTEMPT_BACKOFF_MAX_MS -
    VISION_LAUNCH_HEADROOM_MS
);
// Extra headroom on the SDK's own HTTP timeout so our deadline always fires first.
export const VISION_HTTP_BACKSTOP_EXTRA_MS = 1_500;
// Gemini per-call thinking level. Defaults to `low` (GEMINI_VISION_THINKING_LEVEL): the
// model's own default is a deeper, slower thinking pass, and a production photo check had
// both attempts time out at the slice boundary with no answer at all. `low` keeps a short
// deliberation without that latency. Measured against `gemini-3.8-flash` on `v1beta`,
// `MINIMAL` is rejected with 400 INVALID_ARGUMENT ("Thinking level MINIMAL is not supported
// for this model"), so it is never the default. `minimal|low|medium|high` stay selectable to
// A/B quality vs latency; a rejected level is recovered instead of failing the check (see
// VISION_OPTIONAL_CONFIG_RETRY_TTL_MS). Thinking off is still reachable by setting
// GEMINI_VISION_THINKING_BUDGET=0, which takes precedence over any level.
export const GEMINI_VISION_THINKING_LEVEL = (process.env.GEMINI_VISION_THINKING_LEVEL || 'low')
  .trim()
  .toLowerCase();
// Hard thinking budget (tokens) for models that expose `thinkingBudget` (`0` disables
// thinking entirely — and IS the default while this stays blank, see `visionThinkingConfig`
// in lib/moderation/image/analyzePhotoVision.ts). When set it REPLACES `thinkingLevel` (the
// two are mutually exclusive on the wire). Parsed here as a raw number so this module stays
// free of the server-only Gemini SDK; a rejected value is dropped by the same 400-recovery
// path as the other optional fields.
const visionThinkingBudgetRaw = (process.env.GEMINI_VISION_THINKING_BUDGET || '').trim();
const visionThinkingBudgetParsed = visionThinkingBudgetRaw ? Number(visionThinkingBudgetRaw) : NaN;
export const GEMINI_VISION_THINKING_BUDGET: number | undefined =
  Number.isFinite(visionThinkingBudgetParsed) && visionThinkingBudgetParsed >= 0
    ? visionThinkingBudgetParsed
    : undefined;
// Output token cap for ONE vision attempt. Gemini documents that `maxOutputTokens` applies to
// the combined total of thought tokens and visible output, so a cap sized for the JSON alone
// truncates the reply as soon as the model thinks: the object stops before its closing brace
// and the shared parser reports "no JSON object". The classification JSON is ~120 tokens and
// only generated tokens are billed, so headroom is nearly free; the cap must simply clear a
// thinking burst. 1,200 clears an observed ~620-780 thought burst plus the JSON, which removes
// the double-paid fallback-slice retry a truncation triggers. Override with
// GEMINI_VISION_MAX_OUTPUT_TOKENS.
const VISION_MAX_OUTPUT_TOKENS_DEFAULT = 1_200;
const VISION_MAX_OUTPUT_TOKENS_CEILING = 2_048;
const visionMaxOutputTokensOverride = Number.parseInt(
  (process.env.GEMINI_VISION_MAX_OUTPUT_TOKENS || '').trim(),
  10
);
export const VISION_MAX_OUTPUT_TOKENS =
  Number.isFinite(visionMaxOutputTokensOverride) && visionMaxOutputTokensOverride > 0
    ? Math.min(visionMaxOutputTokensOverride, VISION_MAX_OUTPUT_TOKENS_CEILING)
    : VISION_MAX_OUTPUT_TOKENS_DEFAULT;
// How long a Worker isolate remembers that the vision model rejected the optional request
// config (`thinkingConfig.thinkingLevel` and the per-part `mediaResolution`). Those two are
// the only capability-dependent fields in the request — the prompt, JSON schema, and image
// are what the analysis means — so a 400 INVALID_ARGUMENT on them is a property of the
// model, not of the photo. The provider retries the identical request once without them, then
// omits them for this TTL instead of paying a rejected round-trip on every photo check.
export const VISION_OPTIONAL_CONFIG_RETRY_TTL_MS = 30 * 60_000;
// Workers AI has no AbortSignal support on `env.AI.run`, so its attempt is a raced timer
// rather than a ladder slice. Shared here so the surface has one timeout story.
export const WORKERS_AI_VISION_TIMEOUT_MS = 12_000;

// Client-side analyze-photo budget. Must outlast the whole server ladder plus network
// overhead, otherwise the browser gives up on an answer the Worker is about to send.
export const ANALYZE_PHOTO_CLIENT_TIMEOUT_MS = 70_000;
// Total request passes. One automatic re-check rides out a short upstream blip; the
// manual "Check photo again" action remains the last resort.
export const ANALYZE_PHOTO_CLIENT_RETRY_ATTEMPTS = 2;
export const ANALYZE_PHOTO_CLIENT_RETRY_BACKOFF_MS = 1_500;
// Only spend a second pass when the first one failed FAST (Worker 5xx, rate limit, network
// reset). Once a request has burned the full server ladder there is no point restarting it
// automatically: the citizen gets "Check photo again" instead of a second full-ladder wait.
export const ANALYZE_PHOTO_CLIENT_RETRY_MAX_ELAPSED_MS = 6_000;

// Photo-check budget (`lib/photoCheckBudget.ts`). A validated photo nobody submitted is the
// only vision call that was paid for and never consumed, so each device may keep this many of
// them outstanding inside the window. A successful report/fix submission settles the row
// (refund); re-picking a photo the device already checked is answered from the stored result
// with no provider call at all. A rejection or an upstream skip releases the row, so a citizen
// hunting for a usable photo is never locked out of trying another one.
export const PHOTO_CHECK_MAX_OUTSTANDING = 4;
export const PHOTO_CHECK_OUTSTANDING_WINDOW_MS = 24 * 60 * 60_000;
/** One day past the window, so a rolling evaluation never reads a half-pruned ledger. */
export const PHOTO_CHECK_LEDGER_RETENTION_MS = 2 * 24 * 60 * 60_000;
export const PHOTO_CHECK_LIMIT_MESSAGE =
  "You've checked several photos without posting. Post one you already checked, or try again later.";

// Default Workers AI vision model for IMAGE_VISION_PROVIDER="workers-ai".
// WORKERS_AI_VISION_MODEL overrides it; the override is read at call time (not module load)
// so a variable change takes effect without a rebuild.
export const WORKERS_AI_VISION_MODEL_DEFAULT = '@cf/meta/llama-3.2-11b-vision-instruct';

// PSGC administrative boundaries (lib/geo/adminBoundary.ts), generated by `pnpm psgc:build`
// from OCHA's `cod-ab-phl` set into same-origin static assets. The barangay a citizen sees is
// resolved by point-in-polygon against these files; OpenStreetMap tags are never a barangay
// source (they are frequently a district, e.g. "Cubao" instead of Socorro).
export const PSGC_ASSET_BASE_PATH = '/psgc';
// A pin never waits on a boundary file: past this the pin reports "not confirmed" instead.
export const PSGC_LOOKUP_TIMEOUT_MS = 4_000;
// Parsed boundary documents held per session/isolate: manifest + one region + one LGU.
export const PSGC_CACHE_MAX_FILES = 8;
// Street search in the report form's location correction drawer (`lib/geo/addressSearch/`).
// The minimum length and the debounce are the two numbers that bound upstream volume: one request
// per settled query, never one per keystroke, and nothing at all for a 1-2 letter fragment.
export const ADDRESS_SEARCH_MIN_CHARS = 3;
export const ADDRESS_SEARCH_DEBOUNCE_MS = 300;
export const ADDRESS_SEARCH_LIMIT = 6;
// Per-IP ceiling for `/api/geo/search`. Typed queries are chattier than pin moves, which the
// reverse route caps at 45/min.
export const ADDRESS_SEARCH_RATE_LIMIT_PER_MINUTE = 30;
// One bounded upstream attempt. Past this the route answers from the local city tier and says so.
export const ADDRESS_SEARCH_TIMEOUT_MS = 2_500;
// Server isolate cache, mirroring `serverGeocodeCache`, so a repeated prefix costs no upstream call.
export const ADDRESS_SEARCH_CACHE_MAX = 500;
export const ADDRESS_SEARCH_CACHE_TTL_MS = 15 * 60_000;
// Client mirror of the same rule, so re-opening the drawer never re-asks for a prefix it already has.
export const ADDRESS_SEARCH_QUERY_CACHE_MAX = 60;
export const ADDRESS_SEARCH_QUERY_CACHE_TTL_MS = 10 * 60_000;

# Redaction models (client-only, face/plate blur)

Static ONNX assets for `lib/photoRedaction/`. They are **not** bundled into the Worker
script; they are fetched once per origin by the browser and cached immutably
(`public/_headers`). Replacing a model means adding a new file name and pointing
`REDACTION_*_MODEL_URL` at it — never overwrite in place.

## What lives here, and what is generated

| Path | Committed? | Produced by |
|---|---|---|
| `yunet-faces-fp32.onnx` | yes | `pnpm models:sync --weights` (network, once) |
| `LICENSE` (YuNet, MIT) | yes | same command, so the notice travels with the weights |
| `ort/<REDACTION_ORT_VERSION>/ort-wasm-simd-threaded.{wasm,mjs}` | **no** (gitignored) | `pnpm models:sync`, which copies them out of `node_modules/onnxruntime-web/dist` on every `dev`/`build`/`preview`/`deploy`/`upload` |

The ORT pair is generated rather than committed so it can never drift from `pnpm-lock.yaml`;
the version sits in the path so the immutable cache rule below is honest, and the script refuses
to run when `REDACTION_ORT_VERSION` (`lib/constants.ts`) disagrees with the installed package.
The runtime is served **same-origin** — it used to be fetched from a public CDN, which put a
third party on the critical path of a privacy guarantee and could 404 a dev-tagged build.

The weights are Git-LFS objects upstream: `media.githubusercontent.com` is required, and a plain
`raw.githubusercontent.com` fetch returns a 131-byte pointer. The script verifies both `size`
and `sha256` before writing anything, so a pointer or a swapped model fails the build instead of
silently disabling the blur.

`pnpm models:sync --weights` fetches **both** pinned model groups through one implementation:
the detector above, and the client photo-gate classifier under `public/models/classifier/`
(downloaded only by clients running `CLIENT_GATE_MODE = 'model'`; see that directory's README).

`startRedactionPreload()` (`lib/photoRedaction/preload.ts`) force-downloads every dependency —
ONNX Runtime's pinned `.wasm`/`.mjs` pair and the weights below — as soon as the upload surface
mounts, streaming the bytes so the citizen sees "Setting things up for you. This will only take
a moment..." with a real percentage; the automatic blur runs on its own at 100%. Without the
weights the step reports `disabled`, which is silent and never blocks a photo (this deployment
simply ships no redaction); with them, `REDACTION_POLICY` decides whether a failure informs
(`best_effort`, the default) or blocks (`require`). There is no citizen-drawn blur tool: the
automatic pass is the only redaction path.

## Gate 1 — face detector (YuNet, OpenCV Zoo)

- Source: `face_detection_yunet_2023mar.onnx` (a dynamic-shape `face_detection_yunet_2026may.onnx`
  also exists upstream) from
  https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
- **License: MIT** — the model directory states *"All files in this directory are licensed
  under MIT License."* Redistribution inside a web app is permitted; copy that directory's
  `LICENSE` next to the weights before shipping so the notice travels with the artifact.
- Shipped export: `face_detection_yunet_2023mar.onnx`, **fp32**. Saved here as
  `yunet-faces-fp32.onnx` — **232,589 B**, sha256
  `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`, pinned to the upstream
  commit `f12e1279` and asserted by `pnpm models:sync --weights`. Opset **11**, 106 nodes
  (`Conv`/`Relu`/`MaxPool`/`Resize`/`Transpose`/`Reshape`/`Sigmoid` only). Verified input/output
  contract: **input `input` `1x3x640x640` float32 (STATIC)**, RGB, 0-255, no normalization; outputs
  `cls_<stride>`, `obj_<stride>`, `bbox_<stride>`, `kps_<stride>` for strides 8/16/32 with exactly
  `N = (640/stride)^2` row-major priors (6400 / 1600 / 400) and
  `score = sqrt(sigmoid(cls) * sigmoid(obj))` — see `lib/photoRedaction/yunet.ts`.
- **Rejected: `face_detection_yunet_2023mar_int8bq.onnx`.** The smaller block-quantized int8 export
  is not usable on ONNX Runtime's wasm execution provider. Its graph carries 64 `DequantizeLinear`
  nodes with a `block_size` attribute; the runtime builds a session and then refuses **every**
  `run()` with
  `failed to call OrtRun() … quantize_linear.cc:81 PrepareForQDQ: block_size must be 0 for per-tensor quantization.`
  No session ladder step (`all`, `basic`, `disabled`) changes that, and there is no device on which
  it works — the blur silently reported `models_unavailable` on every client. Blocked int8 has no
  CPU/wasm kernel here; the 110 KB it saved was paid for by shipping no redaction at all. Any future
  quantized candidate must be probed with a synthetic `run()` before it is pinned (see the
  warm-up in `lib/photoRedaction/models.ts`).
- `yunet-faces-int8.onnx` (the retired block-quantized file, 122 KB) is kept for one release cycle
  so a tab already open across the deploy does not 404 its preload — `startRedactionPreload()` maps
  a missing weight to the silent `disabled` status. Delete it once the fp32 build is live.
- **Because the input is static, the detect frame must be that exact square.** The face pass
  therefore letterboxes with `planRedactionFrame(..., { mode: 'square' })` at
  `REDACTION_DETECT_MAX_PX` (640): a `fit` letterbox (640x480 for a 4:3 photo) is a shape error in
  ONNX Runtime, and a frame of the wrong size would also misalign the decoder's prior grid. A
  dynamic-shape export would have to be re-probed and paired with `mode: 'fit'` before it replaces
  this artifact — do not swap the file without re-checking the input dims.
- The model card documents a usable face range of roughly 10-300 px in-frame, and that range is why
  the pass runs at 640 **and** over native crops rather than at one bigger frame. A single 1024/1280
  letterbox would push a close-up face past the 300 px ceiling, and a single 640 pass resamples the
  1200 px upload to ~0.53x, which is where the small faces were being lost.
- **The frame plan is coarse-to-fine, and the artifact stays the pinned one.** Detection used to see
  the whole photo letterboxed into 640, i.e. at `640 / IMAGE_UPLOAD_MAX_PX` ≈ 0.53x — a 20 px face
  arrived as 10.7 px. `planDetectFrames` (`lib/photoRedaction/geometry.ts`) now feeds the SAME
  already-decoded working canvas twice: once whole (close-ups, still inside the model's in-frame
  range) and then as up to 2x2 overlapping native crops (~0.93x, ~1.7x the linear detail), merged by
  one per-kind NMS. No new weights, no second decode, no new session.
  **Deliberately not the upstream `face_detection_yunet_2026may.onnx`**: that file is a dynamic-H/W
  re-export built for OpenCV 5.x's ONNX Runtime engine, and trading an artifact this deployment has
  verified end to end (session ladder, synthetic warm-up, signed attestation) for an unverified one
  is the one trade a privacy guarantee must not make. The ledger line reports `passes=k/n`, so a
  plan cut short by the budget is never mistaken for a complete scan.

## Gate 2 — plate detector (wired, not enabled)

`REDACTION_PLATE_ENABLED` is `false`, but the pass is fully wired: `plates.ts` (decode
contract), `REDACTION_PLATE_DETECT_MAX_PX` (its own, finer frame — a PH plate is far smaller
than a face), `mode: 'square'` letterboxing for static-input detectors, and an aspect/size
filter. Until a plate model ships, plates are covered only if the detector finds them, which is
why the citizen notice names a skipped blur instead of assuming a clean photo.

A plate model ships only when it clears both the license gate and the recall check:

- Permissive lineage only: NanoDet-Plus (**Apache-2.0**, ~1 MB int8, static `1x3x320x320`) or
  an RT-DETR export (Apache-2.0). **No Ultralytics-derived YOLOv8n/v11n weights** (AGPL-3.0
  network-use copyleft), and no stock COCO model — it has no `license plate` class at all.
- Exported ONNX opset 12, dynamic int8, ≤3 MB, emitting **one** detections tensor
  `[1, N, 6]` (or `[1, 6, N]`, or the 5-wide single-class form) of `x1, y1, x2, y2, score,
  class` in detect-frame pixels — i.e. exported *with* its post-processing. Raw
  per-stride/per-anchor heads are not accepted by `decodePlateOutputs`.
- Acceptable front/rear plate recall on ≥20 real Philippine photos, recorded here, before
  `REDACTION_PLATE_ENABLED` flips to `true`.

## Runtime notes

- ORT is a direct `dependencies` entry (`onnxruntime-web`, pinned in `package.json`); its wasm
  pair is copied out of that exact install by `pnpm models:sync`.
- `models.ts` pins `env.wasm.wasmPaths` to the explicit default-build pair served from this
  origin (`/models/redaction/ort/<version>/ort-wasm-simd-threaded.wasm` + `.mjs`, ~14 MB)
  instead of a directory prefix or a CDN, so the setup step knows exactly what to force-download,
  can measure it byte by byte, and ORT's own fetch is a cache hit. A version mismatch between the
  loaded runtime and the served pair fails the setup loudly rather than instantiating a corrupt
  session. The JSEP/asyncify/JSPI variants are never needed because only the `wasm` execution
  provider is registered.
- Persistence: the setup mirrors each asset into a versioned Cache Storage bucket
  (`REDACTION_ASSET_CACHE` + `REDACTION_ASSET_CACHE_VERSION`), so a return visit is a cache read
  even after the browser evicted its HTTP cache — and skips the network entirely. Older buckets
  are deleted after a successful run, and a nearly-full origin persists to the HTTP cache only.
- Single-threaded WASM only: Workers give no COOP/COEP, so `SharedArrayBuffer` is unavailable.
- Budgets: once the setup step is warm, `REDACTION_WARM_BUDGET_MS` covers detect + draw; a caller
  that bypassed the setup uses `REDACTION_COLD_BUDGET_MS`, which also covers the one-time weights
  fetch. `REDACTION_ASSET_STALL_MS` bounds silence (a dead connection fails in seconds), while
  `REDACTION_ASSET_TIMEOUT_MS` is the generous whole-transfer ceiling a slow-but-working 3G
  client legitimately needs. Measured `[redaction] ...` ledger lines are what tune those numbers,
  not guesswork; the setup line reports `transport=cache|network` so the cache actually pays for
  itself in the data.


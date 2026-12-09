# Redaction models (client-only, face/plate blur)

Static ONNX assets for `lib/photoRedaction/`. They are **not** bundled into the Worker
script; they are fetched once per origin by the browser and cached immutably
(`public/_headers`). Replacing a model means adding a new file name and pointing
`REDACTION_*_MODEL_URL` at it — never overwrite in place.

`startRedactionPreload()` (`lib/photoRedaction/preload.ts`) force-downloads every dependency —
ONNX Runtime's pinned `.wasm`/`.mjs` pair and the weights below — as soon as the upload surface
mounts, streaming the bytes so the citizen sees "Setting things up for you. This will only take
a moment..." with a real percentage; the automatic blur runs on its own at 100%. Without the
weights the step reports `disabled`, which is silent and never blocks a photo (this deployment
simply ships no redaction); with them, `REDACTION_POLICY` decides whether a failure informs
(`best_effort`, the default) or blocks (`require`). There is no citizen-drawn blur tool: the
automatic pass is the only redaction path.

## Gate 1 — face detector (YuNet, OpenCV Zoo)

- Source: `face_detection_yunet_2023mar.onnx` (or the dynamic-shape `face_detection_yunet_2026may.onnx`)
  from https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
- **License: MIT** — the model directory states *"All files in this directory are licensed
  under MIT License."* Redistribution inside a web app is permitted; copy that directory's
  `LICENSE` next to the weights before shipping so the notice travels with the artifact.
- Preferred export: `face_detection_yunet_2023mar_int8bq.onnx` (block-quantized int8, same
  accuracy as fp32 on the hard subset) or the `2026may` dynamic-shape export quantized the
  same way. Save it as `yunet-faces-int8.onnx`. Contract expected by
  `lib/photoRedaction/yunet.ts`: input `1x3xHxW` float32, RGB, 0-255, no normalization, both
  axes a multiple of 32; outputs `cls_<stride>`, `obj_<stride>`, `bbox_<stride>`,
  `kps_<stride>` for strides 8/16/32, with `N = (H/stride) * (W/stride)` row-major priors and
  `score = sqrt(sigmoid(cls) * sigmoid(obj))`. The model card documents a usable face range of
  roughly 10-300 px in-frame, which is why the face pass runs at `REDACTION_DETECT_MAX_PX`
  (640) and why an upload needs no larger frame.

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

- ORT is the `onnxruntime-web` version already in the dependency graph (pinned to the one
  `@huggingface/transformers` resolves, so there is a single ORT).
- `models.ts` pins `env.wasm.wasmPaths` to the explicit default-build pair
  (`ort-wasm-simd-threaded.wasm` + `ort-wasm-simd-threaded.mjs`, ~14 MB) instead of a directory
  prefix, so the setup step knows exactly what to force-download, can measure it byte by byte,
  and ORT's own fetch is a cache hit. The JSEP/asyncify/JSPI variants are never needed because
  only the `wasm` execution provider is registered.
- Single-threaded WASM only: Workers give no COOP/COEP, so `SharedArrayBuffer` is unavailable.
- Budgets: once the setup step is warm, `REDACTION_WARM_BUDGET_MS` covers detect + draw; a caller
  that bypassed the setup uses `REDACTION_COLD_BUDGET_MS`, which also covers the one-time weights
  fetch. `REDACTION_ASSET_TIMEOUT_MS` bounds each streamed setup download. Measured
  `[redaction] ...` ledger lines are what tune those numbers, not guesswork.


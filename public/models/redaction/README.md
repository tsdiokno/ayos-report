# Redaction models (client-only, face/plate blur)

Static ONNX assets for `lib/photoRedaction/`. They are **not** bundled into the Worker
script; they are fetched once per origin by the browser and cached immutably
(`public/_headers`). Replacing a model means adding a new file name and pointing
`REDACTION_*_MODEL_URL` at it — never overwrite in place.

## What ships today

Nothing. `lib/photoRedaction/` is wired end to end, but `isRedactionConfigured()` probes
`REDACTION_FACE_MODEL_URL` and, when the file is absent, the pipeline behaves exactly like
the pre-redaction pipeline (no detect pass, no notice). Dropping a model here activates it.

## Gate 1 — face detector (YuNet, OpenCV Zoo)

- Source: `face_detection_yunet_2023mar.onnx` from
  https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
- Its per-model `LICENSE` **must be copied next to the weights** before this is shipped:
  redistribution inside a web app has to be permitted, and the notice has to travel with
  the artifact.
- Quantize offline to dynamic int8 (`onnxruntime.quantization.quantize_dynamic`) and save as
  `yunet-faces-int8.onnx`. Contract expected by `lib/photoRedaction/yunet.ts`: input
  `1x3xHxW` float32, RGB, 0-255, no normalization, both axes a multiple of 32; outputs
  `cls_<stride>`, `obj_<stride>`, `bbox_<stride>`, `kps_<stride>` for strides 8/16/32, with
  `N = (H/stride) * (W/stride)` row-major priors and
  `score = sqrt(sigmoid(cls) * sigmoid(obj))`.

## Gate 2 — plate detector (not enabled)

`REDACTION_PLATE_ENABLED` is `false`. A plate model ships only when it clears both the
license gate and the recall check:

- Permissive lineage only: NanoDet-Plus (Apache-2.0, static `1x3x320x320`) or an RT-DETR
  export (Apache-2.0). **No Ultralytics-derived YOLOv8n/v11n weights** (AGPL-3.0 network-use
  copyleft), and no stock COCO YOLO — it has no `license plate` class at all.
- Exported ONNX opset 12, dynamic int8, ≤3 MB, and acceptable front/rear plate recall on
  ≥20 real Philippine photos.
- Decode contract must be documented in `lib/photoRedaction/` next to the face decoder
  before it is wired into `redactPhoto`.

## Runtime notes

- ORT is the `onnxruntime-web` version already in the dependency graph (pinned to the one
  `@huggingface/transformers` resolves, so there is a single ORT and a single WASM download).
  Its `.wasm` is fetched from the same pinned CDN path transformers uses; only the weights
  live here.
- Single-threaded WASM only: Workers give no COOP/COEP, so `SharedArrayBuffer` is unavailable.

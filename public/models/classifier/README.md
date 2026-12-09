# Classifier model (client photo cost gate)

Static ONNX asset for `lib/moderation/image/clientGate/`. Not bundled into the Worker script;
fetched once per origin by the browser and cached immutably (`public/_headers`). Replacing the
model means adding a new file name and pointing `CLIENT_GATE_MODEL_URL` at it — never overwrite
in place, because the URL is the cache key.

| Path | Committed? | Produced by |
|---|---|---|
| `mobilenetv2-12-int8.onnx` | yes | `pnpm models:sync --weights` (network, once) |
| `LICENSE` (Apache-2.0, ONNX Model Zoo) | yes | same command, so the notice travels with the weights |

## Gate 1 — ImageNet int8 classifier (MobileNetV2, ONNX Model Zoo)

- Source: `validated/vision/classification/mobilenet/model/mobilenetv2-12-int8.onnx` from
  https://github.com/onnx/models — **Apache-2.0**, redistribution permitted with the notice
  shipping next to the weights (that is what `LICENSE` here is).
- Pinned as `mobilenetv2-12-int8.onnx` — **3,655,033 B**, sha256
  `cc028fe6cae7bc11a4ff53cfc9b79c920e8be65ce33a904ec3e2a8f66d77f95f`, asserted by
  `pnpm models:sync --weights`. The repo stores models in Git LFS: `media.githubusercontent.com`
  is required, and a plain `raw.githubusercontent.com` fetch returns a ~132-byte pointer.
- Contract expected by `lib/moderation/image/clientGate/`: input `1x3x224x224` float32, RGB,
  pixel values in `[0,1]` then normalized with mean `[0.485,0.456,0.406]` and std
  `[0.229,0.224,0.225]` (`CLIENT_GATE_INPUT_MEAN` / `CLIENT_GATE_INPUT_STD`); output 1,000 raw
  class scores (**logits**, softmax applied client-side). Documented top-1 68.30 %, top-5 88.44 %.
- Class indices are the 0-based line numbers of
  `validated/vision/classification/synset.txt` (1,000 lines). The two frozen families live in
  `clientGate/imageNet.ts` with their quoted synset names; verified examples: `916` web site,
  `917` comic book, `918` crossword puzzle, `921` book jacket, `922` menu, `919` street sign,
  `920` traffic light, `640` manhole cover, `733` pole.

## Why this model and not CLIP

The gate answers one question — *is this frame a document or a screen?* — and passes everything
else. ImageNet has no `pothole` class, so an allow-list would reject real streets; a blocked list
of high-confidence document/screen classes does not. A general vision-language model would answer
a richer question at 6-40x the bytes (MobileCLIP-S0's vision encoder alone is 11.85 MB int8, its
text encoder 42.8 MB), and the retired CLIP stage shipped ~153 MB for prompts that never changed
per citizen. If the `[gate]` ledger ever shows a class of junk this family misses, the next step
is a vision-only encoder with build-time prompt embeddings — not the text encoder back.

## Runtime notes

- The runtime is the ONNX Runtime that `lib/photoRedaction/models.ts` already owns and
  force-downloads for the blur step (`~14 MB` wasm pair, pinned same-origin). This model adds
  **only** its 3.5 MB weight; `clientGate/session.ts` never configures `env.wasm`.
- **Not downloaded by default.** `CLIENT_GATE_MODE` ships as `'heuristics'`, so no citizen fetches
  these bytes until the classifier is calibrated on real device photos (the `[gate]` ledger line
  logs `blurVar`/`white`/`mean` plus the top class, and `await __ayosGateProbe(file)` in dev runs
  both tiers on a local file).
- Persistence: the weight is streamed by `lib/photoRedaction/assets.ts` into the versioned Cache
  Storage bucket, so a return visit is a cache read.
- Failure is always `skipped`, never a block: a missing weight, a shape mismatch or an inference
  timeout leaves the photo on the normal path.

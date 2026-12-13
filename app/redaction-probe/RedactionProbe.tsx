'use client';

import { useEffect, useRef, useState } from 'react';
import { REDACTION_PATCH_PROBE_PX } from '@/lib/constants';
import { renderRedactedPhoto } from '@/lib/photoRedaction/draw';
import { measureEdgeEnergy } from '@/lib/photoRedaction/paint';

/** One square frame with a face-sized box, so the spec has one deterministic region to measure. */
const FRAME_PX = 480;
const BOX = { x: 160, y: 120, w: 160, h: 160 };

/**
 * A deterministic high-detail fixture: a gradient with a 4 px checkerboard and drawn features. A
 * sharp patch measures tens of edge-energy; the treatment must drive that to a small fraction.
 */
function buildFixture(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = FRAME_PX;
  canvas.height = FRAME_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context not available');

  const gradient = ctx.createLinearGradient(0, 0, FRAME_PX, FRAME_PX);
  gradient.addColorStop(0, '#1b3a5c');
  gradient.addColorStop(1, '#e0a34a');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, FRAME_PX, FRAME_PX);

  for (let y = 0; y < FRAME_PX; y += 4) {
    for (let x = 0; x < FRAME_PX; x += 4) {
      ctx.fillStyle = (x / 4 + y / 4) % 2 === 0 ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.4)';
      ctx.fillRect(x, y, 4, 4);
    }
  }

  // Coarse features, so the patch keeps something for the probe to measure after the pyramid.
  ctx.strokeStyle = '#ffd166';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(BOX.x + BOX.w / 2, BOX.y + BOX.h / 2, 46, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(BOX.x + 30, BOX.y + 40);
  ctx.lineTo(BOX.x + BOX.w - 30, BOX.y + BOX.h - 40);
  ctx.stroke();
  return canvas;
}

/** The runtime's own metric, on the same bounded probe, so the spec and the patch agree. */
function probeEnergy(canvas: HTMLCanvasElement): number {
  const scale = Math.min(1, REDACTION_PATCH_PROBE_PX / Math.max(BOX.w, BOX.h));
  const width = Math.max(2, Math.round(BOX.w * scale));
  const height = Math.max(2, Math.round(BOX.h * scale));
  const probe = document.createElement('canvas');
  probe.width = width;
  probe.height = height;
  const ctx = probe.getContext('2d');
  if (!ctx) return 0;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(canvas, BOX.x, BOX.y, BOX.w, BOX.h, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return measureEdgeEnergy(data, width, height);
}

interface ProbeResult {
  before: number | null;
  after: number | null;
  treatment: string;
  detail?: string;
}

export default function RedactionProbe() {
  const outputRef = useRef<HTMLCanvasElement | null>(null);
  const [result, setResult] = useState<ProbeResult>({
    before: null,
    after: null,
    treatment: 'pending',
  });

  useEffect(() => {
    // Yield out of the mount task before doing canvas work (and before reporting its result):
    // the probe must never block the host's first paint, and React forbids a synchronous
    // setState from an effect body.
    const timer = window.setTimeout(() => {
      try {
        const source = buildFixture();
        const before = probeEnergy(source);
        const drawn = renderRedactedPhoto(
          { image: source, width: source.width, height: source.height, release: () => {} },
          [{ kind: 'face', score: 1, ...BOX }],
          'auto',
          { maxPx: FRAME_PX }
        );
        const output = outputRef.current;
        output?.getContext('2d')?.drawImage(drawn.canvas, 0, 0);
        setResult({
          before,
          after: probeEnergy(drawn.canvas),
          treatment: drawn.treatment,
        });
      } catch (err) {
        setResult({
          before: null,
          after: null,
          treatment: 'error',
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const { before, after, treatment, detail } = result;
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6 text-sm">
      <h1 className="text-lg font-bold">Redaction paint probe</h1>
      <p>
        Demo-only harness for <code>renderRedactedPhoto</code>. The spec asserts that the box&apos;s
        edge energy falls to at most 35% of its original value, on every project.
      </p>
      <canvas ref={outputRef} width={FRAME_PX} height={FRAME_PX} className="w-full rounded-xl" />
      <div
        data-testid="redaction-probe"
        data-before={before === null ? '' : before.toFixed(3)}
        data-after={after === null ? '' : after.toFixed(3)}
        data-treatment={treatment}
        className="grid grid-cols-2 gap-2"
      >
        <span>treatment</span>
        <span data-testid="redaction-treatment">{treatment}</span>
        <span>edge energy before</span>
        <span>{before === null ? '—' : before.toFixed(3)}</span>
        <span>edge energy after</span>
        <span>{after === null ? '—' : after.toFixed(3)}</span>
        {detail ? <span className="col-span-2 text-red-700">{detail}</span> : null}
      </div>
    </main>
  );
}

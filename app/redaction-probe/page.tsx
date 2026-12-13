import { notFound } from 'next/navigation';
import { IS_DUMMY_MODE_ENABLED } from '@/lib/demoConfig';
import RedactionProbe from './RedactionProbe';

/**
 * Demo-only harness for the real `renderRedactedPhoto`, driven by `tests/redaction.spec.ts`.
 *
 * It exists because the paint path cannot be proven in Node: the decision depends on a real 2D
 * canvas, and the failure this guards (a treatment that paints nothing) only shows up in a real
 * engine. Production builds 404 it — a probe route must never be a shipped surface.
 */
export default function RedactionProbePage() {
  if (!IS_DUMMY_MODE_ENABLED) notFound();
  return <RedactionProbe />;
}

'use client';

import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '../Button';

interface MarkFixedSuccessViewProps {
  onDone: () => void;
}

/**
 * Uniform, neutral confirmation. Never reveals whether the submission changed the
 * resolution state or was silently ignored as an equal/lower resubmission.
 */
export const MarkFixedSuccessView: React.FC<MarkFixedSuccessViewProps> = ({ onDone }) => {
  return (
    <div className="text-center py-6 space-y-4">
      <div className="w-14 h-14 mx-auto rounded-full bg-positive text-white flex items-center justify-center shadow-xs border border-positive-600/40">
        <CheckCircle2 className="w-8 h-8" />
      </div>

      <h3 className="text-lg font-black text-stone-950">Thank you!</h3>

      <Button
        variant="default"
        size="md"
        fullWidth
        onClick={onDone}
        className="font-black"
      >
        Back to Feed
      </Button>
    </div>
  );
};

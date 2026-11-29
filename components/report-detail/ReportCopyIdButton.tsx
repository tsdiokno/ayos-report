'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '../Button';

interface ReportCopyIdButtonProps {
  reportId: string;
}

export const ReportCopyIdButton: React.FC<ReportCopyIdButtonProps> = ({ reportId }) => {
  const [idCopied, setIdCopied] = useState(false);

  const handleCopyId = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(reportId);
      setIdCopied(true);
      setTimeout(() => setIdCopied(false), 2000);
    } catch {
      // Ignore clipboard write errors in restricted contexts
    }
  };

  return (
    <Button
      variant="subtle"
      size="xs"
      shape="square"
      onClick={handleCopyId}
      aria-label={`Copy report ID #${reportId}`}
      title={`Tap to copy #${reportId}`}
      className={`font-semibold tabular-nums tracking-wider ${
        idCopied
          ? 'text-positive'
          : 'text-stone-700 hover:text-stone-950'
      }`}
    >
      <span>#{reportId}</span>
      {idCopied ? (
        <>
          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
          <span className="tracking-normal font-bold">Copied</span>
        </>
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
    </Button>
  );
};

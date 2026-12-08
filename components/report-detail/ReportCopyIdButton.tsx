'use client';

import React from 'react';
import { Check, Copy } from 'lucide-react';
import { useClipboardCopy } from '@/hooks/useClipboardCopy';
import { Button } from '../Button';

interface ReportCopyIdButtonProps {
  reportId: string;
}

export const ReportCopyIdButton: React.FC<ReportCopyIdButtonProps> = ({ reportId }) => {
  const { copied: idCopied, copy } = useClipboardCopy();

  return (
    <Button
      variant="subtle"
      size="xs"
      shape="square"
      onClick={() => void copy(reportId)}
      aria-label={`Copy report ID #${reportId}`}
      title={`Tap to copy #${reportId}`}
      className={`font-semibold tabular-nums tracking-wider ${
        idCopied
          ? 'text-positive'
          : 'text-stone-700'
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

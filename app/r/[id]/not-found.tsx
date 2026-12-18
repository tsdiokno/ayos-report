import Link from 'next/link';
import { ArrowLeft, SearchX } from 'lucide-react';
import { buttonVariants } from '@/components/Button';

export default function ReportPermalinkNotFound() {
  return (
    <div className="min-h-screen bg-stone-100 text-stone-950 flex flex-col items-center justify-center p-4 text-center">
      <div className="max-w-sm w-full bg-stone-50 border border-stone-200 rounded-xl squircle p-6 space-y-4 shadow-2xs">
        <div className="w-11 h-11 rounded-full bg-stone-100 border border-stone-200 flex items-center justify-center mx-auto text-stone-500">
          <SearchX className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-lg font-black text-stone-950 tracking-tight">
            Report Not Found
          </h1>
          <p className="text-xs text-stone-600 leading-relaxed">
            No active report matches this reference ID. Check the 6-character code or return to the public feed.
          </p>
        </div>
        <Link
          href="/"
          className={buttonVariants({
            variant: 'default',
            size: 'md',
            fullWidth: true,
            className: 'text-xs',
          })}
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Return to Feed</span>
        </Link>
      </div>
    </div>
  );
}

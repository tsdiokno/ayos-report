import Link from 'next/link';
import { buttonVariants } from '@/components/Button';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-stone-50 flex flex-col items-center justify-center p-4 text-center">
      <h2 className="text-2xl font-black text-stone-950 mb-2">Page Not Found</h2>
      <p className="text-sm text-stone-600 mb-4">The requested report or page could not be found.</p>
      <Link
        href="/"
        className={buttonVariants({
          variant: 'default',
          size: 'md',
          className: 'text-sm',
        })}
      >
        Return to Feed
      </Link>
    </div>
  );
}

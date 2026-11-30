export const runtime = 'edge';

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getServerReportById } from '@/lib/db/serverStore';
import { hydrateUrbanReport } from '@/lib/db/migrations';
import { PermalinkReportView } from '@/components/PermalinkReportView';
import { APP_NAME } from '@/lib/brand';

export const dynamic = 'force-dynamic';

interface PermalinkPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PermalinkPageProps): Promise<Metadata> {
  const { id } = await params;
  const found = await getServerReportById(id);
  if (!found) {
    return {
      title: `Report Not Found · ${APP_NAME}`,
      description: `This report reference could not be found on ${APP_NAME}.`,
    };
  }

  const hydrated = hydrateUrbanReport(found.report, found.fixProofs);
  const title = `#${hydrated.id} ${hydrated.displayTitle} · ${APP_NAME}`;
  const description =
    hydrated.description?.trim() ||
    `Public infrastructure report #${hydrated.id} at ${hydrated.location.street}, ${hydrated.location.city}.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'article',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
  };
}

export default async function ReportPermalinkPage({ params }: PermalinkPageProps) {
  const { id } = await params;
  const found = await getServerReportById(id);

  if (!found) {
    notFound();
  }

  const hydrated = hydrateUrbanReport(found.report, found.fixProofs);
  return <PermalinkReportView initialReport={hydrated} />;
}

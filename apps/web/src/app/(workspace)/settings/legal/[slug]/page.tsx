import { notFound } from 'next/navigation';
import { LEGAL_DOCUMENTS, findLegalDocument } from '@/components/settings/legal-documents';
import { LegalText } from '@/components/settings/new/Texts';

/** The set is fixed and known when the site is built. */
export function generateStaticParams() {
  return LEGAL_DOCUMENTS.map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const doc = findLegalDocument((await params).slug);
  return { title: doc ? `${doc.title} — StartOva` : 'Legal — StartOva' };
}

export default async function LegalDocumentPage({ params }: { params: Promise<{ slug: string }> }) {
  const doc = findLegalDocument((await params).slug);
  if (!doc) notFound();
  return <LegalText doc={doc} />;
}

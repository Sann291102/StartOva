import { Suspense } from 'react';
import { PaperBook } from '@/console/pages/PaperBook';

export const metadata = { title: 'Paper book' };

export default function Page() {
  return <Suspense><PaperBook /></Suspense>;
}

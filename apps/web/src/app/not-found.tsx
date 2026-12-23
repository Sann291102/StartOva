import Link from 'next/link';
import { buttonClasses } from '@startova/ui';
import { PublicBox, PublicFrame } from '@/components/public/PublicFrame';

export const metadata = { title: 'Page not found · StartOva' };

export default function NotFound() {
  return (
    <PublicFrame>
      <PublicBox title="This page does not exist">
        <p>The address may be old. Your account and paper trades are not affected.</p>
        <div className="flex flex-wrap gap-2">
          <Link href="/dashboard" className={buttonClasses()}>Go to Home</Link>
          <Link href="/research" prefetch={false} className={buttonClasses({ variant: 'outline' })}>Search</Link>
        </div>
      </PublicBox>
    </PublicFrame>
  );
}

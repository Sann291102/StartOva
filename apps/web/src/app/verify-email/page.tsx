import { Suspense } from 'react';
import { VerifyEmailClient } from './VerifyEmailClient';

export const metadata = {
  title: 'Verify your email · StartOva',
  description: 'Confirm your email address to finish setting up your StartOva account.',
};

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailClient />
    </Suspense>
  );
}

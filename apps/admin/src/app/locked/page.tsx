import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SignIn } from '@/console/pages/SignIn';
import { ADMIN_SESSION_COOKIE_NAME, lockedOperator } from '@/lib/operatorSession';

export const metadata = { title: 'Locked' };

export default async function Page() {
  const operator = await lockedOperator((await cookies()).get(ADMIN_SESSION_COOKIE_NAME)?.value);
  if (!operator) redirect('/login');
  return <Suspense><SignIn lockedBy={operator.name ?? operator.email} /></Suspense>;
}

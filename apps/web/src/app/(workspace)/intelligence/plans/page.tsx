import { PlansPage } from '@/components/intelligence/new/PlansPage';

export const metadata = { title: 'StartOva Intelligence plans' };

/** Open to everybody who is signed in, with or without a plan, so that days can be added. */
export default function IntelligencePlansPage() {
  return <PlansPage />;
}

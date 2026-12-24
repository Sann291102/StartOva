import { Plans } from '@/components/intelligence/new/Plans';

export const metadata = { title: 'StartOva Intelligence plans' };

/** Open to everybody who is signed in, with or without a plan, so that days or the add-on can be added. */
export default function IntelligencePlansPage() {
  return <Plans />;
}

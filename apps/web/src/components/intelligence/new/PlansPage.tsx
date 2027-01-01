'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@startova/ui';

/** The plans come when somebody opens them: every page of the app fetches this address ahead, and the price lists with it. */
export const PlansPage = dynamic(() => import('./Plans').then((m) => m.Plans), { ssr: false, loading: () => <div className="px-5 py-5"><Skeleton className="h-[420px] w-full" /></div> });

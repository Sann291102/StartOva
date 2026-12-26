'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@startova/ui';

/** The rail links here from every page, and what it links to is fetched beforehand: the screen itself comes when it is opened. */
export const Backtesting = dynamic(() => import('./Backtesting').then((m) => m.Backtesting), { loading: () => <Skeleton className="m-5 h-[520px]" /> });

'use client';

import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '@/lib/api';
import { intelligenceKeys } from '../api';
import { liveInterval } from '../live';
import type { CalmResponse, MotionResponse } from './model';

/** Candles close every five minutes; a finished pass of the scan also asks for a new read through the live stream. */
const READ_MS = 60_000;
/** The daily candles change once an evening. */
const CALM_MS = 30 * 60_000;
const again = (n: number, err: unknown) => n < 1 && !(err instanceof ApiError && err.status < 500);

/** One answer for five of the pictures, so that a change of picture waits for nothing. */
export const useMotion = (on: boolean) =>
  useQuery({ queryKey: intelligenceKeys.motion, queryFn: () => api('/workstation/motion') as Promise<MotionResponse>, refetchInterval: liveInterval(READ_MS), enabled: on, retry: again });

export const useCalm = (on: boolean) =>
  useQuery({ queryKey: intelligenceKeys.calm, queryFn: () => api('/workstation/motion/calm') as Promise<CalmResponse>, staleTime: CALM_MS, refetchInterval: CALM_MS, enabled: on, retry: again });

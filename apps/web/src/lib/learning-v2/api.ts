'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { qk } from '@/lib/query/keys';
import type { AnalyticsResponse, AnswerInput, AttemptResponse, ExamplesResponse, Feedback, FinishResponse, LessonResponse, PathsResponse } from './types';

/** Typed wrappers over `/learning/v2/*` (services/api LearningV2Controller). */
export const learningV2Api = {
  paths: () => api('/learning/v2/paths') as Promise<PathsResponse>,
  lesson: (id: string) => api(`/learning/v2/lessons/${encodeURIComponent(id)}`) as Promise<LessonResponse>,
  complete: (id: string) => api(`/learning/v2/lessons/${encodeURIComponent(id)}/complete`, { method: 'POST', body: '{}' }) as Promise<{ ok: boolean }>,
  startQuiz: (id: string) => api(`/learning/v2/lessons/${encodeURIComponent(id)}/quiz`, { method: 'POST', body: '{}' }) as Promise<AttemptResponse>,
  attempt: (attemptId: string) => api(`/learning/v2/quiz/${encodeURIComponent(attemptId)}`) as Promise<AttemptResponse>,
  answer: (attemptId: string, position: number, input: AnswerInput) =>
    api(`/learning/v2/quiz/${encodeURIComponent(attemptId)}/answer`, { method: 'POST', body: JSON.stringify({ position, ...input }) }) as Promise<Feedback>,
  finish: (attemptId: string) => api(`/learning/v2/quiz/${encodeURIComponent(attemptId)}/finish`, { method: 'POST', body: '{}' }) as Promise<FinishResponse>,
  analytics: () => api('/learning/v2/analytics') as Promise<AnalyticsResponse>,
  examples: (id: string) => api(`/learning/v2/lessons/${encodeURIComponent(id)}/examples`) as Promise<ExamplesResponse>,
};

/** True when the API refused a premium lesson (403): the beginner track is open, the rest needs Learning Pro. */
export function isLockedError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403;
}

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 400);
}

export function usePaths() {
  return useQuery({ queryKey: qk.learning.v2Paths(), queryFn: () => learningV2Api.paths() });
}

export function useLessonV2(id: string) {
  return useQuery({
    queryKey: qk.learning.v2Lesson(id),
    queryFn: () => learningV2Api.lesson(id),
    // A 403 (premium lesson) or 404 is an answer, not a blip.
    retry: (count, err) => !(err instanceof ApiError && (err.status === 403 || err.status === 404)) && count < 2,
  });
}

/** Historical examples for a lesson; the server re-reads stored candles at most every 15 minutes. */
export function useLessonExamples(id: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.learning.v2Examples(id),
    queryFn: () => learningV2Api.examples(id),
    enabled,
    staleTime: 10 * 60_000,
    retry: (count, err) => !(err instanceof ApiError && (err.status === 403 || err.status === 404)) && count < 1,
  });
}

export function useLearningAnalytics() {
  return useQuery({ queryKey: qk.learning.v2Analytics(), queryFn: () => learningV2Api.analytics() });
}

/** Anything a quiz or a "mark as read" changes: paths, lesson status, analytics. */
export function useInvalidateLearningV2() {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: ['learning', 'v2'] });
}

export function useCompleteLessonV2() {
  const invalidate = useInvalidateLearningV2();
  return useMutation({ mutationFn: (id: string) => learningV2Api.complete(id), onSuccess: invalidate });
}

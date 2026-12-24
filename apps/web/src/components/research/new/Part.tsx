'use client';

import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { DataTable, Skeleton, Unavailable, type DataColumn } from '@startova/ui';
import type { ResearchSection } from '@/lib/research/types';

/** One part of a company page: waiting, failed, not published (in the server's words), or there. */
export function Part<T>({ query, what, children, height = 120 }: { query: UseQueryResult<ResearchSection<T>>; what: string; children: (data: T) => ReactNode; height?: number }) {
  if (query.data?.available) return <>{children(query.data.data)}</>;
  if (query.data) return <p className="text-[13px] text-muted" role="status">{query.data.reason}</p>;
  if (query.isError) return <Unavailable reason={`${what} cannot be loaded right now.`} detail={query.error.message} onRetry={() => void query.refetch()} busy={query.isFetching} />;
  return <div aria-hidden="true"><Skeleton className="w-full" style={{ height }} /></div>;
}

/** The same for a part of the answer that is already here. */
export function Given<T>({ section, children }: { section: ResearchSection<T>; children: (data: T) => ReactNode }) {
  return section.available ? <>{children(section.data)}</> : <p className="text-[13px] text-muted" role="status">{section.reason}</p>;
}

export const Missing = ({ children = 'Not reported' }: { children?: ReactNode }) => <span className="text-muted">{children}</span>;

/** A table of a few fixed rows: the first cell names the row. */
export function Rows({ caption, head, rows, testId }: { caption: string; head: readonly ReactNode[]; rows: ReadonlyArray<{ key: string; cells: readonly ReactNode[] }>; testId?: string }) {
  type Row = (typeof rows)[number];
  const columns = head.map((label, i): DataColumn<Row> => ({ key: String(i), label, cell: (r) => r.cells[i] ?? <Missing /> }));
  return <div data-testid={testId}><DataTable caption={caption} columns={columns} rows={rows} rowKey={(r) => r.key} /></div>;
}

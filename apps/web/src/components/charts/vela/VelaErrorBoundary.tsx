'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { cn } from '@startova/ui';

interface Props {
  children: ReactNode;
  height?: number;
  className?: string;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Error boundary around Vela chart instances. If WebGL2 context creation or
 * canvas initialization fails in an unsupported environment, the panel renders
 * an honest unavailable notice instead of crashing the trading workspace.
 */
export class VelaErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Chart renderer failed to initialize.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (process.env.NODE_ENV !== 'production') {
      console.error('[VelaErrorBoundary]', error, info);
    }
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          className={cn(
            'flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-border bg-card px-4 text-center',
            this.props.className,
          )}
          style={{ height: this.props.height ?? 320 }}
          role="alert"
        >
          <p className="text-[12px] font-semibold text-muted">Chart unavailable in this browser</p>
          <p className="max-w-md text-[11px] leading-relaxed text-faint">{this.state.message}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

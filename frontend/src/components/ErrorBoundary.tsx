import React, { Component, ReactNode, ErrorInfo } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

/**
 * Catches render/lifecycle errors in child components so a single crashing
 * workspace (e.g. WebGL context lost, Three.js error) doesn't blank the
 * entire editor window. Renders the fallback (or a default message) instead.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ errorInfo });
    console.error('[NIU ErrorBoundary] Caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <div
          className="flex h-full min-h-0 w-full flex-col items-center justify-center bg-surface-dim text-on-surface"
          role="alert"
          aria-live="polite"
        >
          <div className="flex max-w-md flex-col items-center gap-3 rounded-xs border border-error bg-error-container p-6 text-center">
            <span className="material-symbols-outlined text-[32px] text-error" aria-hidden="true">
              error
            </span>
            <span className="font-title text-title-sm text-on-error">
              NIU workspace error
            </span>
            <p className="font-body text-body-sm text-on-error-variant">
              {this.state.error?.message || 'Unknown error'}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, error: null, errorInfo: null });
              }}
              className="rounded-xs border border-primary bg-primary-container px-gutter-xs py-gutter-2xs font-label text-label-sm text-on-primary hover:bg-primary hover:text-on-primary"
            >
              Reload workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

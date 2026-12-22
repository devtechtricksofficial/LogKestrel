import { Component, type ReactNode } from 'react';
import { ErrorState } from './ui.tsx';

/** Last resort for rendering bugs: a message and a way out instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState
        error={new Error('This page hit an unexpected problem')}
        onRetry={() => window.location.reload()}
      />
    );
  }
}

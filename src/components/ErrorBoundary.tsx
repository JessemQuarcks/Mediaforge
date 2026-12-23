import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Catches an error thrown while drawing what is inside it, so one bad thing
 * on screen doesn't blank the whole page: `fallback` is drawn in its place.
 * It tries again when `resetKey` changes (the document it was drawing is
 * gone, undone or replaced), or when the fallback calls `reset`.
 */
export class ErrorBoundary extends Component<
  {
    children: ReactNode;
    fallback: (error: Error, reset: () => void) => ReactNode;
    onError?: (error: Error, info: ErrorInfo) => void;
    resetKey?: unknown;
  },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prev: { resetKey?: unknown }) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  reset = () => this.setState({ error: null });

  render() {
    return this.state.error ? this.props.fallback(this.state.error, this.reset) : this.props.children;
  }
}

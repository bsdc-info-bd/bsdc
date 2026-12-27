import { Component, type ErrorInfo, type ReactElement, type ReactNode } from 'react';
import { Banner, Button } from './primitives';

type Props = {
  readonly name: string;
  readonly onRetry: () => void;
  readonly children: ReactNode;
};

type State = { readonly error: Error | null };

/**
 * One error boundary per console screen.
 *
 * Without it, a throw inside any screen unmounts the whole console behind the
 * shared shell boundary and every tab reads as broken. With it, a failing
 * screen reports inside its own workspace while the rail, header and every
 * other tab keep working, and switching tabs resets the failure so a
 * transient database hiccup does not poison the screen until a reload.
 */
export class TabBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error(
      `[bsdc-kit] the "${this.props.name}" screen failed to render`,
      error,
      info.componentStack,
    );
  }

  override componentDidUpdate(previous: Props): void {
    // A new screen starts clean: the boundary resets itself when the shell
    // shows a different tab or remounts the same one after a retry.
    if (previous.children !== this.props.children && this.state.error !== null) {
      this.setState({ error: null });
    }
  }

  override render(): ReactElement {
    const { error } = this.state;
    if (error === null) return <>{this.props.children}</>;
    return (
      <main role="alert" style={{ maxWidth: '48rem' }}>
        <Banner tone="bad" title={`The ${this.props.name} screen could not load`}>
          <p className="kit-small">
            Something failed while opening this screen. Everything else in this console is still
            working; retry the screen or move to another one.
          </p>
          <p className="kit-small kit-mono" style={{ overflowWrap: 'anywhere' }}>
            {error.message || 'Unknown rendering error'}
          </p>
          <div className="kit-row">
            <Button type="button" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
            <Button type="button" variant="quiet" onClick={this.props.onRetry}>
              Reload screen
            </Button>
          </div>
        </Banner>
      </main>
    );
  }
}

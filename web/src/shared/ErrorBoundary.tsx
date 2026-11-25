import { RotateCcw, TriangleAlert } from 'lucide-react';
import { Component, Fragment, type ReactNode } from 'react';
import { Button } from './ui.tsx';
import { clearResourceCache } from './useResource.ts';

interface State { error: Error | null; attempt: number }

// One screen's crash stays inside that screen: the rail, the palette and every other screen keep working.
export class ErrorBoundary extends Component<{ children: ReactNode; onHome?: () => void }, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> { return { error }; }

  render() {
    const { error, attempt } = this.state;
    // Keyed by attempt, so a retry starts the screen from scratch.
    if (!error) return <Fragment key={attempt}>{this.props.children}</Fragment>;
    // A screen whose code could not be fetched (the app was rebuilt meanwhile) needs a fresh page, not a retry.
    const stale = /dynamically imported module|Failed to fetch|Importing a module script failed/i.test(error.message);
    return (
      <section role="alert" aria-labelledby="screen-problem" className="surface mx-auto mt-6 max-w-xl space-y-3 rounded-panel p-6 shadow-card">
        <div className="flex items-center gap-2.5">
          <TriangleAlert aria-hidden className="size-5 shrink-0 text-bad" />
          <h1 id="screen-problem" className="display text-title-lg font-semibold">This screen hit a problem</h1>
        </div>
        <p className="text-body text-muted">
          {stale ? 'ERZA was updated while this page was open, so this screen could not load. Reload the page to pick up the new version; unsent messages are kept.'
            : 'Nothing was lost, and the rest of ERZA still works. Try the screen again; if it keeps failing, reload the page.'}
        </p>
        <details className="text-note text-muted">
          <summary className="cursor-pointer select-none hover:text-ink">What went wrong</summary>
          <pre dir="auto" className="bidi mt-2 max-h-40 overflow-auto rounded-box bg-sunk p-2 font-mono text-meta whitespace-pre-wrap text-ink">{error.message}</pre>
        </details>
        <div className="flex flex-wrap gap-2">
          {stale
            ? <Button tone="primary" icon={RotateCcw} onClick={() => window.location.reload()}>Reload the page</Button>
            : <Button tone="primary" icon={RotateCcw} onClick={() => { clearResourceCache(); this.setState({ error: null, attempt: attempt + 1 }); }}>Try again</Button>}
          {this.props.onHome && <Button tone="quiet" onClick={this.props.onHome}>Go to ERZA</Button>}
        </div>
      </section>
    );
  }
}

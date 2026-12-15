import { Component, type ReactNode } from "react";

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="content">
          <div className="banner bad" style={{ flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
            <strong>This screen failed to render</strong>
            <span className="mono small">{this.state.error.message}</span>
            <button className="btn sm" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

"use client";

import { Component, type ReactNode } from "react";
import { ErrorState } from "@/components/ui/states";

interface State {
  error: unknown;
}

/** Catches render errors inside a screen so the shell stays usable. Screens wrap their body in it. */
export class FeatureBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: unknown): State {
    return { error };
  }
  render() {
    if (this.state.error) {
      return <ErrorState error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    }
    return this.props.children;
  }
}

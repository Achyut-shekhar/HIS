import { Component } from "react";
import { useRouteError } from "react-router";
import { ErrorScreen } from "./ErrorScreen.jsx";

/** Catches render errors outside the router (providers, layout). */
export class AppErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // No patient data in the console: the component stack only.
    console.error("Screen crashed", error?.name, info?.componentStack);
  }

  render() {
    if (this.state.error) return <ErrorScreen error={this.state.error} onRetry={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}

/** Router errorElement: a crash in one page shows this instead of a blank screen. */
export function RouteError() {
  const error = useRouteError();
  return <ErrorScreen error={error} />;
}

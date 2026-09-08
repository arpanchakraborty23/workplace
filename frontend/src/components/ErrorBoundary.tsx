import React, { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught runtime error in component tree:", error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    window.location.href = "/home";
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="flex min-h-[50vh] flex-col items-center justify-center p-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/15 text-destructive mb-4">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-foreground mb-1">
            Something went wrong rendering this page
          </h2>
          <p className="text-xs text-muted-foreground max-w-md mb-4">
            {this.state.error?.message || "An unexpected error occurred while loading this view."}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={this.handleReload} className="gap-1.5 text-xs h-8">
              <RefreshCw className="h-3.5 w-3.5" />
              Reload Page
            </Button>
            <Button size="sm" onClick={this.handleGoHome} className="gap-1.5 text-xs h-8">
              <Home className="h-3.5 w-3.5" />
              Go to Home
            </Button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}


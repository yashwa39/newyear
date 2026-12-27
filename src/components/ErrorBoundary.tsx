import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#0e122b] text-[#f5efe6] p-6">
          <div className="pixel-panel max-w-md w-full p-6 text-center space-y-4">
            <h1 className="font-pixel text-lg text-[#ffe499]">Wishfield Paused</h1>
            <p className="text-sm text-[#d4c9eb]">
              Something interrupted the meadow scene. Please reload to return to the twilight field.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="pixel-btn-gold font-pixel text-xs px-6 py-2.5 cursor-pointer"
            >
              Reload Meadow
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, LogIn } from 'lucide-react';

interface Props {
    children: ReactNode;
    fallback?: ReactNode;
    onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface State {
    hasError: boolean;
    error: Error | null;
    errorInfo: ErrorInfo | null;
    errorType: 'general' | 'auth' | 'network' | null;
}

/**
 * Error boundary that catches and handles authentication-related errors
 * Distinguishes between auth errors and general errors for appropriate handling
 */
class AuthErrorBoundaryClass extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = {
            hasError: false,
            error: null,
            errorInfo: null,
            errorType: null
        };
    }

    static getDerivedStateFromError(error: Error): Partial<State> {
        // Determine error type based on error message
        let errorType: 'general' | 'auth' | 'network' | null = 'general';
        
        if (error.message.includes('401') || error.message.includes('Unauthorized')) {
            errorType = 'auth';
        } else if (error.message.includes('Failed to fetch') || error.message.includes('Network')) {
            errorType = 'network';
        }

        return {
            hasError: true,
            error,
            errorType
        };
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('AuthErrorBoundary caught an error:', error, errorInfo);
        
        this.setState({
            error,
            errorInfo
        });

        // Call custom error handler if provided
        if (this.props.onError) {
            this.props.onError(error, errorInfo);
        }
    }

    private handleRetry = () => {
        this.setState({
            hasError: false,
            error: null,
            errorInfo: null,
            errorType: null
        });
    };

    private handleGoToLogin = () => {
        // Navigate to login page with return_to parameter
        const currentPath = window.location.pathname + window.location.search;
        window.location.href = `/login?return_to=${encodeURIComponent(currentPath)}`;
    };

    private handleRefresh = () => {
        window.location.reload();
    };

    render() {
        if (this.state.hasError) {
            // Custom fallback if provided
            if (this.props.fallback) {
                return this.props.fallback;
            }

            const { errorType, error } = this.state;

            // Auth-specific error UI
            if (errorType === 'auth') {
                return (
                    <div className="min-h-screen flex items-center justify-center bg-background p-4">
                        <div className="max-w-md w-full bg-card border rounded-lg shadow-lg p-6 text-center">
                            <div className="mb-6">
                                <LogIn className="w-16 h-16 text-orange-500 mx-auto mb-4" />
                                <h1 className="text-2xl font-bold text-foreground mb-2">
                                    Authentication Required
                                </h1>
                                <p className="text-muted-foreground">
                                    Your session has expired or you need to sign in to continue.
                                </p>
                            </div>
                            
                            <div className="space-y-3">
                                <button
                                    onClick={this.handleGoToLogin}
                                    className="w-full bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md transition-colors"
                                >
                                    Sign In
                                </button>
                                <button
                                    onClick={this.handleRefresh}
                                    className="w-full bg-secondary text-secondary-foreground hover:bg-secondary/80 px-4 py-2 rounded-md transition-colors flex items-center justify-center gap-2"
                                >
                                    <RefreshCw className="w-4 h-4" />
                                    Refresh Page
                                </button>
                            </div>

                            {process.env.NODE_ENV === 'development' && error && (
                                <details className="mt-6 text-left">
                                    <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
                                        Error Details
                                    </summary>
                                    <pre className="mt-2 text-xs bg-muted p-3 rounded overflow-auto text-red-600">
                                        {error.stack}
                                    </pre>
                                </details>
                            )}
                        </div>
                    </div>
                );
            }

            // Network error UI
            if (errorType === 'network') {
                return (
                    <div className="min-h-screen flex items-center justify-center bg-background p-4">
                        <div className="max-w-md w-full bg-card border rounded-lg shadow-lg p-6 text-center">
                            <div className="mb-6">
                                <AlertTriangle className="w-16 h-16 text-yellow-500 mx-auto mb-4" />
                                <h1 className="text-2xl font-bold text-foreground mb-2">
                                    Connection Error
                                </h1>
                                <p className="text-muted-foreground">
                                    Unable to connect to the server. Please check your connection and try again.
                                </p>
                            </div>
                            
                            <div className="space-y-3">
                                <button
                                    onClick={this.handleRetry}
                                    className="w-full bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md transition-colors flex items-center justify-center gap-2"
                                >
                                    <RefreshCw className="w-4 h-4" />
                                    Try Again
                                </button>
                                <button
                                    onClick={this.handleRefresh}
                                    className="w-full bg-secondary text-secondary-foreground hover:bg-secondary/80 px-4 py-2 rounded-md transition-colors"
                                >
                                    Refresh Page
                                </button>
                            </div>

                            {process.env.NODE_ENV === 'development' && error && (
                                <details className="mt-6 text-left">
                                    <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
                                        Error Details
                                    </summary>
                                    <pre className="mt-2 text-xs bg-muted p-3 rounded overflow-auto text-red-600">
                                        {error.stack}
                                    </pre>
                                </details>
                            )}
                        </div>
                    </div>
                );
            }

            // General error UI
            return (
                <div className="min-h-screen flex items-center justify-center bg-background p-4">
                    <div className="max-w-md w-full bg-card border rounded-lg shadow-lg p-6 text-center">
                        <div className="mb-6">
                            <AlertTriangle className="w-16 h-16 text-red-500 mx-auto mb-4" />
                            <h1 className="text-2xl font-bold text-foreground mb-2">
                                Something went wrong
                            </h1>
                            <p className="text-muted-foreground">
                                An unexpected error occurred. Please try again or contact support if the problem persists.
                            </p>
                        </div>
                        
                        <div className="space-y-3">
                            <button
                                onClick={this.handleRetry}
                                className="w-full bg-primary text-primary-foreground hover:bg-primary/90 px-4 py-2 rounded-md transition-colors"
                            >
                                Try Again
                            </button>
                            <button
                                onClick={this.handleRefresh}
                                className="w-full bg-secondary text-secondary-foreground hover:bg-secondary/80 px-4 py-2 rounded-md transition-colors"
                            >
                                Refresh Page
                            </button>
                        </div>

                        {process.env.NODE_ENV === 'development' && error && (
                            <details className="mt-6 text-left">
                                <summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">
                                    Error Details
                                </summary>
                                <pre className="mt-2 text-xs bg-muted p-3 rounded overflow-auto text-red-600">
                                    {error.stack}
                                </pre>
                            </details>
                        )}
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

/**
 * Wrapper component to use hooks inside class component
 */
export function AuthErrorBoundary({ children, ...props }: Props) {
    return <AuthErrorBoundaryClass {...props}>{children}</AuthErrorBoundaryClass>;
}

export default AuthErrorBoundary;
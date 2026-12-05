interface LoadingScreenProps {
    message?: string;
    fullScreen?: boolean;
}

/**
 * Loading screen component shown during auth checks and page transitions
 */
export function LoadingScreen({
    message = 'Loading...',
    fullScreen = true
}: LoadingScreenProps) {
    const containerClass = fullScreen
        ? 'fixed inset-0 z-50 flex items-center justify-center bg-background'
        : 'flex items-center justify-center p-8';

    return (
        <div className={containerClass}>
            <div className="flex flex-col items-center gap-6">
                <div className="w-16 h-16">
                    <svg
                        className="w-full h-full animate-spin text-primary"
                        viewBox="0 0 50 50"
                    >
                        <circle
                            className="stroke-current"
                            cx="25"
                            cy="25"
                            r="20"
                            fill="none"
                            strokeWidth="4"
                            strokeDasharray="90, 150"
                            strokeLinecap="round"
                        />
                    </svg>
                </div>
                <p className="text-muted-foreground font-medium animate-pulse">{message}</p>
            </div>
        </div>
    );
}

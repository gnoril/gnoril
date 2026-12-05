import { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/stores/kratosAuthStore';
import { LoadingScreen } from './LoadingScreen';

export function AuthCallback() {
    const navigate = useNavigate();
    const checkAuth = useAuthStore(state => state.checkAuth);
    const [status, setStatus] = useState<string>("Initializing...");
    const [error, setError] = useState<string | null>(null);
    const retryCountRef = useRef<number>(0);
    const MAX_RETRIES = 5;

    useEffect(() => {
        let mounted = true;
        let timeoutId: NodeJS.Timeout;

        const checkAndRedirect = async () => {
            setStatus("Checking authentication...");

            try {
                await checkAuth();

                // Wait for state to update
                await new Promise(resolve => setTimeout(resolve, 100));

                if (!mounted) return;

                const isAuthed = useAuthStore.getState().user !== null;
                console.log(`[AuthCallback] User authenticated:`, isAuthed);

                if (isAuthed) {
                    console.log('[AuthCallback] SUCCESS! User is logged in');
                    navigate('/dashboard', { replace: true });
                } else {
                    retryCountRef.current += 1;
                    if (retryCountRef.current >= MAX_RETRIES) {
                        console.log('[AuthCallback] Max retries reached, redirecting to login');
                        setError('Authentication failed. Redirecting to login...');
                        setTimeout(() => {
                            if (mounted) {
                                navigate('/login', { replace: true });
                            }
                        }, 1500);
                    } else {
                        console.log(`[AuthCallback] Retry ${retryCountRef.current}/${MAX_RETRIES}`);
                        timeoutId = setTimeout(checkAndRedirect, 1000);
                    }
                }
            } catch (error) {
                if (mounted) {
                    console.error('[AuthCallback] Authentication failed:', error);
                    setError('Authentication failed. Please try again.');
                }
            }
        };

        checkAndRedirect();

        return () => {
            mounted = false;
            clearTimeout(timeoutId);
        };
    }, [checkAuth, navigate]);

    if (error) {
        return (
            <div className="flex flex-col items-center justify-center h-screen space-y-4 p-8 bg-red-50 text-red-900">
                <h1 className="text-2xl font-bold">Authentication Error</h1>
                <p>{error}</p>
                
                <button onClick={() => navigate('/login')} className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700">
                    Back to Login
                </button>
            </div>
        );
    }

    return (
        <div className="flex flex-col items-center justify-center h-screen space-y-4">
            <LoadingScreen message={status} />
            <div className="max-w-md text-xs text-gray-500 text-center px-4">
                <p>Please wait while we secure your session...</p>
            </div>
        </div>
    );
}

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoginForm, useAuthStore } from '@/components/auth';

export function LoginPage() {
    const navigate = useNavigate();
    const { user, isInitialized } = useAuthStore();

    // Clear logout intent flag when login page loads - user wants to log in again
    useEffect(() => {
        const wasLogoutIntent = sessionStorage.getItem('gnoril_logout_intent');
        if (wasLogoutIntent) {
            console.log('[LoginPage] Clearing logout intent flag for fresh login');
            sessionStorage.removeItem('gnoril_logout_intent');
        }
    }, []);

    console.log('[LoginPage] Rendering..., user:', user?.email, 'isInitialized:', isInitialized);

    // Redirect to dashboard if already authenticated
    useEffect(() => {
        if (isInitialized && user) {
            console.log('[LoginPage] Already authenticated, redirecting to dashboard');
            navigate('/', { replace: true });
        }
    }, [isInitialized, user, navigate]);

    // Handle social login click - redirects to API gateway which redirects to Kratos
    const handleSocialLogin = async (provider: 'google' | 'microsoft' | 'github') => {
        console.log('[LoginPage] Social login clicked:', provider);
        try {
            window.location.href = `/auth/social/${provider}/init?flow_type=login`;
        } catch (err) {
            console.error('Social login init failed:', err);
        }
    };

    // Show loading while checking auth (only on initial app load, not here)
    if (!isInitialized) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800 px-4">
                <div className="text-center">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
                    <p className="text-muted-foreground">Checking authentication...</p>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800 px-4">
            <LoginForm
                onSuccess={() => navigate('/', { replace: true })}
                onSocialLoginClick={handleSocialLogin}
            />
        </div>
    );
}

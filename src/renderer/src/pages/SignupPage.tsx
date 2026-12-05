import { useNavigate } from 'react-router-dom';
import { SignupForm } from '@/components/auth';

export function SignupPage() {
    const navigate = useNavigate();

    const handleSuccess = (email: string, flowId: string) => {
        // Redirect to verification page with email and flow ID
        navigate(`/verification?email=${encodeURIComponent(email)}&flow=${flowId}`);
    };

    const handleSocialLogin = async (provider: 'google' | 'microsoft' | 'github') => {
        try {
            // Redirect to Kratos OIDC flow with flow_type=registration
            window.location.href = `/auth/social/${provider}/init?flow_type=registration`;
        } catch (err) {
            console.error('Social login init failed:', err);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800 px-4">
            <SignupForm onSuccess={handleSuccess} onSocialLoginClick={handleSocialLogin} />
        </div>
    );
}

import { PasswordReset } from '@/components/auth';

export function ForgotPasswordPage() {
    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800 px-4">
            <PasswordReset />
        </div>
    );
}

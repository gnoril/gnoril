import { useSearchParams } from 'react-router-dom';
import { VerificationForm } from '@/components/auth';

export function VerificationPage() {
  const [searchParams] = useSearchParams();
  
  const email = searchParams.get('email') || undefined;
  const flowId = searchParams.get('flow') || undefined;

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-800 px-4">
      <VerificationForm email={email} flowId={flowId} />
    </div>
  );
}

import { useState } from 'react';
import { Shield, Smartphone, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface MFAVerifyProps {
  onVerify: (code: string, method: 'totp' | 'sms') => void;
  onBack?: () => void;
}

export function MFAVerify({ onVerify, onBack }: MFAVerifyProps) {
  const [totpCode, setTotpCode] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [method, setMethod] = useState<'totp' | 'sms'>('totp');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    const code = method === 'totp' ? totpCode : smsCode;

    if (!code || code.length < 6) {
      setError('Please enter a valid verification code');
      setIsLoading(false);
      return;
    }

    try {
      const response = await fetch('/api/auth/session/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mfaCode: code,
          mfaMethod: method,
        }),
        credentials: 'include',
      });

      const data = await response.json();

      if (data.success) {
        onVerify(code, method);
      } else {
        setError(data.message || 'Invalid verification code');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="space-y-6">
        <div className="text-center space-y-2">
          <Shield className="mx-auto h-12 w-12 text-primary" />
          <h2 className="text-3xl font-bold tracking-tight">Two-Factor Authentication</h2>
          <p className="text-sm text-muted-foreground">
            Enter the code from your authenticator app
          </p>
        </div>

        <div className="flex justify-center space-x-2 mb-6">
          <button
            type="button"
            onClick={() => setMethod('totp')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              method === 'totp'
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            }`}
          >
            <Smartphone className="h-5 w-5 mr-2" />
            Authenticator App
          </button>
          <button
            type="button"
            onClick={() => setMethod('sms')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              method === 'sms'
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            }`}
          >
            <RefreshCw className="h-5 w-5 mr-2" />
            SMS Code
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="code" className="text-sm font-medium">
              {method === 'totp' ? 'Authenticator Code' : 'SMS Code'}
            </label>
            <div className="relative">
              <input
                id="code"
                type="text"
                placeholder="123456"
                value={method === 'totp' ? totpCode : smsCode}
                onChange={(e) => {
                  if (method === 'totp') setTotpCode(e.target.value);
                  else setSmsCode(e.target.value);
                }}
                maxLength={6}
                className="flex h-12 w-full rounded-md border border-input bg-transparent px-3 py-2 text-2xl font-mono text-center tracking-widest ring-offset-background file:border-0 file:bg-transparent placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={isLoading}
                required
              />
            </div>
          </div>

          {error && (
            <div className="bg-destructive/15 text-destructive p-3 rounded-md">
              {error}
            </div>
          )}

          <div className="flex flex-col space-y-3">
            <Button
              type="submit"
              className="w-full"
              disabled={isLoading}
            >
              {isLoading ? 'Verifying...' : 'Verify'}
            </Button>

            <Button
              type="button"
              variant="ghost"
              onClick={onBack}
              disabled={isLoading}
            >
              Back
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

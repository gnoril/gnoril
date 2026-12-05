import { useState } from 'react';
import { Smartphone, Shield, CheckCircle, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface MFASetupProps {
  onCancel?: () => void;
  onSuccess?: () => void;
}

export function MFASetup({ onCancel, onSuccess }: MFASetupProps) {
  const [qrCodeUrl, setQrCodeUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'generate' | 'verify'>('generate');

  const handleGenerate = async () => {
    setError('');
    setIsLoading(true);

    try {
      const response = await fetch('/api/auth/mfa/totp/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      const data = await response.json();

      if (data.success) {
        setQrCodeUrl(data.qrCodeUrl);
        setSecret(data.secret);
      } else {
        setError(data.message || 'Failed to generate MFA code');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerify = async () => {
    setError('');
    setIsLoading(true);

    try {
      const response = await fetch('/api/auth/mfa/totp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: verificationCode }),
        credentials: 'include',
      });

      const data = await response.json();

      if (data.success) {
        onSuccess?.();
      } else {
        setError(data.message || 'Invalid verification code');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const copySecret = () => {
    navigator.clipboard.writeText(secret);
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="space-y-6">
        <div className="text-center space-y-2">
          <h2 className="text-3xl font-bold tracking-tight">Set up Two-Factor Authentication</h2>
          <p className="text-sm text-muted-foreground">
            Scan the QR code with your authenticator app to enable 2FA
          </p>
        </div>

        {step === 'generate' ? (
          <div className="space-y-6">
            <Button
              type="button"
              onClick={handleGenerate}
              disabled={isLoading}
              className="w-full"
            >
              {isLoading ? 'Generating...' : 'Generate QR Code'}
            </Button>

            {error && (
              <div className="bg-destructive/15 text-destructive p-3 rounded-md">
                {error}
              </div>
            )}

            {qrCodeUrl && (
              <div className="space-y-6">
                <div className="bg-white p-4 rounded-md mx-auto w-64">
                  <img
                    src={qrCodeUrl}
                    alt="QR Code for authenticator app"
                    className="w-full h-auto"
                  />
                </div>

                <div className="bg-secondary/20 p-4 rounded-md space-y-4">
                  <h3 className="text-sm font-semibold mb-2">Manual setup</h3>
                  <p className="text-sm text-muted-foreground mb-3">
                    If you can't scan the QR code, enter this code manually:
                  </p>
                  <div className="flex items-center space-x-2">
                    <code className="bg-background px-3 py-2 rounded text-sm font-mono border">
                      {secret}
                    </code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={copySecret}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStep('verify')}
                  className="w-full"
                >
                  I've scanned the QR code
                </Button>
              </div>
            )}

            <div className="text-center">
              <Button
                type="button"
                variant="ghost"
                onClick={onCancel}
                disabled={isLoading}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="verificationCode" className="text-sm font-medium">
                  Verification Code
                </label>
                <div className="relative">
                  <Shield className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <input
                    id="verificationCode"
                    type="text"
                    placeholder="123456"
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value)}
                    className="flex h-10 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 pl-10"
                    disabled={isLoading}
                    maxLength={6}
                  />
                </div>
              </div>

              {error && (
                <div className="bg-destructive/15 text-destructive p-3 rounded-md">
                  {error}
                </div>
              )}

              <Button
                type="button"
                onClick={handleVerify}
                disabled={isLoading || verificationCode.length !== 6}
                className="w-full"
              >
                {isLoading ? 'Verifying...' : 'Verify and Enable'}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => setStep('generate')}
                className="w-full"
              >
                Back
              </Button>
            </div>

            <div className="text-center text-sm text-muted-foreground space-y-3">
              <p>
                <CheckCircle className="inline h-4 w-4 mr-1 text-green-600" />
                Open your authenticator app (Google Authenticator, Authy, etc.)
              </p>
              <p>
                <Smartphone className="inline h-4 w-4 mr-1 text-blue-600" />
                Enter the 6-digit code displayed by the app
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

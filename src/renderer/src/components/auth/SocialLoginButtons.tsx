import { useState } from 'react';
import { Chrome, Github } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface SocialLoginButtonsProps {
  onGoogleClick?: () => void;
  onGitHubClick?: () => void;
  disabled?: boolean;
}

export function SocialLoginButtons({
  onGoogleClick,
  onGitHubClick,
  disabled = false,
}: SocialLoginButtonsProps) {
  const [googleLoading, setGoogleLoading] = useState(false);
  const [githubLoading, setGithubLoading] = useState(false);

  const handleGoogleClick = async () => {
    if (googleLoading || githubLoading) return;

    setGoogleLoading(true);
    try {
      await onGoogleClick?.();
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleGitHubClick = async () => {
    if (googleLoading || githubLoading) return;

    setGithubLoading(true);
    try {
      await onGitHubClick?.();
    } finally {
      setGithubLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t" />
        </div>
        <span className="relative flex justify-center text-xs uppercase">
          <span className="bg-background px-2">Or continue with</span>
        </span>
      </div>

      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={handleGoogleClick}
        disabled={disabled || googleLoading || githubLoading}
      >
        {googleLoading ? (
          <div className="flex items-center justify-center">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          </div>
        ) : (
          <>
            <Chrome className="mr-2 h-4 w-4" />
            Google
          </>
        )}
      </Button>

      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={handleGitHubClick}
        disabled={disabled || googleLoading || githubLoading}
      >
        {githubLoading ? (
          <div className="flex items-center justify-center">
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          </div>
        ) : (
          <>
            <Github className="mr-2 h-4 w-4" />
            GitHub
          </>
        )}
      </Button>
    </div>
  );
}

import { useState, useCallback } from 'react';

interface UseLinkInterceptOptions {
    onExternalLink?: (href: string) => void;
}

interface UseLinkInterceptReturn {
    pendingLink: string | null;
    handleLinkClick: (e: React.MouseEvent | MouseEvent) => void;
    confirmNavigation: () => void;
    cancelNavigation: () => void;
}

/**
 * Hook to intercept external link clicks and show confirmation.
 * 
 * @example
 * const { pendingLink, handleLinkClick, confirmNavigation, cancelNavigation } = useLinkIntercept();
 * 
 * <div onClick={handleLinkClick}>
 *   {children}
 * </div>
 * 
 * {pendingLink && (
 *   <LinkConfirmDialog
 *     href={pendingLink}
 *     onConfirm={confirmNavigation}
 *     onCancel={cancelNavigation}
 *   />
 * )}
 */
export function useLinkIntercept(options: UseLinkInterceptOptions = {}): UseLinkInterceptReturn {
    const [pendingLink, setPendingLink] = useState<string | null>(null);

    const handleLinkClick = useCallback((e: React.MouseEvent | MouseEvent) => {
        const target = e.target as HTMLElement;
        const link = target.closest('a');

        if (link) {
            const href = link.getAttribute('href');
            if (href && (href.startsWith('http') || href.startsWith('mailto'))) {
                e.preventDefault();
                e.stopPropagation();
                setPendingLink(href);
                options.onExternalLink?.(href);
            }
        }
    }, [options]);

    const confirmNavigation = useCallback(() => {
        if (pendingLink) {
            window.open(pendingLink, '_blank');
            setPendingLink(null);
        }
    }, [pendingLink]);

    const cancelNavigation = useCallback(() => {
        setPendingLink(null);
    }, []);

    return {
        pendingLink,
        handleLinkClick,
        confirmNavigation,
        cancelNavigation,
    };
}

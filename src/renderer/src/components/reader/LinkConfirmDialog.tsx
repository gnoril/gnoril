import { FiExternalLink, FiAlertTriangle } from 'react-icons/fi';

interface LinkConfirmDialogProps {
    href: string | null;
    onConfirm: () => void;
    onCancel: () => void;
}

export function LinkConfirmDialog({ href, onConfirm, onCancel }: LinkConfirmDialogProps) {
    if (!href) return null;

    return (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-card border border-border p-6 rounded-xl shadow-lg max-w-sm w-full space-y-4 animate-in zoom-in-95 duration-200">
                <div className="flex flex-col items-center text-center gap-2">
                    <div className="w-12 h-12 rounded-full bg-yellow-500/10 flex items-center justify-center mb-2">
                        <FiAlertTriangle className="w-6 h-6 text-yellow-500" />
                    </div>
                    <h3 className="text-lg font-semibold text-foreground">External Link Warning</h3>
                    <p className="text-sm text-muted-foreground">
                        You are about to leave the book and visit an external website.
                    </p>
                </div>

                <div className="bg-muted/50 p-3 rounded-lg border border-border/50">
                    <div className="flex items-center gap-2 text-xs text-foreground/70 font-mono break-all line-clamp-3">
                        <FiExternalLink className="shrink-0 w-3 h-3" />
                        {href}
                    </div>
                </div>

                <div className="flex gap-3 pt-2">
                    <button
                        onClick={onCancel}
                        className="flex-1 px-4 py-2 text-sm font-medium text-foreground bg-secondary hover:bg-secondary/80 rounded-lg transition-colors"
                    >
                        Go Back
                    </button>
                    <button
                        onClick={onConfirm}
                        className="flex-1 px-4 py-2 text-sm font-medium text-primary-foreground bg-primary hover:bg-primary/90 rounded-lg transition-colors shadow-sm"
                    >
                        Visit Link
                    </button>
                </div>
            </div>
        </div>
    );
}

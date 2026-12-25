import { useEffect, useState } from 'react';
import { FiArrowRight, FiBookOpen, FiClock } from 'react-icons/fi';
import { fetchBookStats, type BookReadingStats } from '@/services/api';

interface ContinueReadingBook {
    id: string;
    title: string;
    author?: string;
    coverImage?: string;
    progress?: number;
}

interface ContinueReadingCardProps {
    book: ContinueReadingBook | undefined;
    onOpen: (bookId: string) => void;
}

function formatTimeLeft(mins: number | null | undefined): string | null {
    if (mins === null || mins === undefined) return null;
    if (mins <= 0) return 'Done';
    if (mins < 60) return `~${mins}m left`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `~${h}h ${m}m left` : `~${h}h left`;
}

export function ContinueReadingCard({ book, onOpen }: ContinueReadingCardProps) {
    const [stats, setStats] = useState<BookReadingStats | null>(null);

    useEffect(() => {
        if (!book?.id) {
            setStats(null);
            return;
        }
        let cancelled = false;
        fetchBookStats(book.id)
            .then((data) => {
                if (!cancelled) setStats(data);
            })
            .catch(() => {
                if (!cancelled) setStats(null);
            });
        return () => {
            cancelled = true;
        };
    }, [book?.id]);

    if (!book) return null;

    const progress = Math.max(0, Math.min(100, stats?.progress_percent ?? book.progress ?? 0));
    const roundedProgress = Math.round(progress);
    const timeLeftLabel = formatTimeLeft(stats?.estimated_minutes_left);
    const snippet = stats?.last_snippet;
    const chapter = stats?.last_chapter;

    return (
        <button
            type="button"
            onClick={() => onOpen(book.id)}
            className="w-full text-left mb-4 rounded-xl border border-border bg-muted/10 hover:bg-muted/20 hover:border-foreground/20 transition-all p-4 flex items-center gap-4 group"
        >
            {/* Cover */}
            <div className="w-16 h-24 shrink-0 rounded-lg overflow-hidden bg-muted border border-border flex items-center justify-center shadow-sm">
                {book.coverImage ? (
                    <img
                        src={book.coverImage}
                        alt={book.title}
                        className="w-full h-full object-cover"
                    />
                ) : (
                    <FiBookOpen className="w-6 h-6 text-muted-foreground/60" />
                )}
            </div>

            {/* Content */}
            <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Continue Reading
                        </div>
                        <h3 className="text-sm font-semibold text-foreground truncate">
                            {book.title}
                        </h3>
                        <p className="text-xs text-muted-foreground truncate">
                            {book.author}
                            {chapter ? ` · ${chapter}` : ''}
                        </p>
                    </div>
                    <span className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground group-hover:text-foreground transition-colors">
                        Resume
                        <FiArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </span>
                </div>

                {snippet && (
                    <p className="text-xs text-foreground/75 italic line-clamp-2 leading-relaxed border-l-2 border-primary/30 pl-2.5">
                        “{snippet}”
                    </p>
                )}

                {/* Progress bar + remaining time */}
                <div className="flex items-center gap-3 pt-0.5">
                    <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                            className="h-full rounded-full bg-primary transition-all duration-300"
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                    <span className="text-[11px] font-mono text-foreground/80 shrink-0">
                        {roundedProgress}%
                    </span>
                    {timeLeftLabel && (
                        <span
                            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground shrink-0"
                            title={stats?.is_personalized ? 'Based on your reading pace' : 'Estimated at 250 WPM'}
                        >
                            <FiClock className="w-3 h-3" />
                            {timeLeftLabel}
                        </span>
                    )}
                </div>
            </div>
        </button>
    );
}

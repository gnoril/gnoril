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
        <div
            onClick={() => onOpen(book.id)}
            className="w-full text-left mb-8 rounded-2xl border border-border bg-muted/10 hover:bg-muted/15 hover:border-foreground/20 transition-all p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-stretch gap-6 sm:gap-8 cursor-pointer group"
        >
            {/* Cover */}
            <div className="w-28 h-40 sm:w-32 sm:h-48 shrink-0 rounded-xl overflow-hidden bg-muted border border-border flex items-center justify-center shadow-sm">
                {book.coverImage ? (
                    <img
                        src={book.coverImage}
                        alt={book.title}
                        className="w-full h-full object-cover"
                    />
                ) : (
                    <FiBookOpen className="w-8 h-8 text-muted-foreground/60" />
                )}
            </div>

            {/* Content */}
            <div className="flex-1 min-w-0 w-full flex flex-col justify-between gap-5 py-1">
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/80">
                            Continue Reading
                        </div>
                        <h3 className="text-xl font-semibold text-foreground leading-snug truncate">
                            {book.title}
                        </h3>
                        <p className="text-xs text-muted-foreground truncate">
                            {book.author || 'Unknown Author'}
                            {chapter ? ` · ${chapter}` : ''}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpen(book.id);
                        }}
                        title="Resume reading"
                        aria-label="Resume reading"
                        className="shrink-0 w-10 h-10 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm hover:opacity-90 active:scale-95 transition-all cursor-pointer"
                    >
                        <FiArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                    </button>
                </div>

                {snippet ? (
                    <p className="text-[14px] text-foreground/75 italic line-clamp-3 leading-7 border-l-2 border-primary/35 pl-4 my-1">
                        “{snippet}”
                    </p>
                ) : (
                    <p className="text-xs text-muted-foreground/70 italic py-1">
                        Open this book to save your reading position and preview your last read passage here.
                    </p>
                )}

                {/* Progress bar + remaining time */}
                <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-mono font-medium text-foreground/80">
                            {roundedProgress}% complete
                        </span>
                        {timeLeftLabel && (
                            <span
                                className="inline-flex items-center gap-1"
                                title={stats?.is_personalized ? 'Based on your reading pace' : 'Estimated at 250 WPM'}
                            >
                                <FiClock className="w-3 h-3" />
                                {timeLeftLabel}
                            </span>
                        )}
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                            className="h-full rounded-full bg-primary transition-all duration-300"
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}

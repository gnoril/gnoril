import { useEffect, useMemo, useState } from 'react';
import { FiChevronDown, FiChevronUp, FiClock, FiTrendingUp } from 'react-icons/fi';
import { fetchReadingHeatmap, type HeatmapStats } from '@/services/api';

function formatDuration(seconds: number): string {
    if (seconds <= 0) return '0m';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
    if (mins > 0) return `${mins}m`;
    return `${seconds}s`;
}

function fmtLocalDay(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${da}`;
}

function intensityClass(seconds: number): string {
    if (seconds <= 0) return 'bg-muted/40';
    if (seconds < 15 * 60) return 'bg-emerald-500/25';
    if (seconds < 30 * 60) return 'bg-emerald-500/45';
    if (seconds < 60 * 60) return 'bg-emerald-500/70';
    return 'bg-emerald-500';
}

export function ReadingHeatmap() {
    const [stats, setStats] = useState<HeatmapStats | null>(null);
    const [collapsed, setCollapsed] = useState<boolean>(() => {
        try {
            return localStorage.getItem('gnoril-heatmap-collapsed') === 'true';
        } catch {
            return false;
        }
    });

    useEffect(() => {
        let cancelled = false;
        fetchReadingHeatmap(365)
            .then((data) => {
                if (!cancelled) setStats(data);
            })
            .catch(() => {
                // Non-fatal if stats unavailable yet
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const toggleCollapsed = () => {
        setCollapsed((prev) => {
            const next = !prev;
            try {
                localStorage.setItem('gnoril-heatmap-collapsed', String(next));
            } catch {
                // ignore
            }
            return next;
        });
    };

    const weeks = useMemo(() => {
        const byDay = new Map<string, { seconds: number; books: number }>();
        for (const row of stats?.days || []) {
            byDay.set(row.day, { seconds: row.duration_seconds, books: row.books_count });
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const start = new Date(today);
        start.setDate(start.getDate() - 52 * 7 + 1);
        // Align to Sunday
        start.setDate(start.getDate() - start.getDay());

        const grid: { day: string; seconds: number; books: number }[][] = [];
        let week: { day: string; seconds: number; books: number }[] = [];
        const cur = new Date(start);
        while (cur <= today) {
            const ds = fmtLocalDay(cur);
            const entry = byDay.get(ds) || { seconds: 0, books: 0 };
            week.push({ day: ds, seconds: entry.seconds, books: entry.books });
            if (week.length === 7) {
                grid.push(week);
                week = [];
            }
            cur.setDate(cur.getDate() + 1);
        }
        if (week.length > 0) grid.push(week);
        return grid;
    }, [stats]);

    const totalLabel = formatDuration(stats?.total_seconds || 0);
    const currentStreak = stats?.current_streak || 0;
    const longestStreak = stats?.longest_streak || 0;

    return (
        <div className="mb-5 rounded-xl border border-border bg-muted/10 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-semibold text-foreground/90">Reading Activity</span>
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <FiClock className="w-3.5 h-3.5" />
                        {totalLabel} total
                    </span>
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <FiTrendingUp className="w-3.5 h-3.5" />
                        {currentStreak}d streak
                        {longestStreak > currentStreak ? ` (best ${longestStreak}d)` : ''}
                    </span>
                </div>
                <button
                    type="button"
                    onClick={toggleCollapsed}
                    className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                    title={collapsed ? 'Expand reading heatmap' : 'Collapse reading heatmap'}
                >
                    {collapsed ? <FiChevronDown className="w-4 h-4" /> : <FiChevronUp className="w-4 h-4" />}
                </button>
            </div>

            {!collapsed && (
                <div className="mt-3 overflow-x-auto pb-1">
                    <div className="inline-flex gap-[3px]">
                        {weeks.map((week, wIdx) => (
                            <div key={wIdx} className="flex flex-col gap-[3px]">
                                {week.map((cell) => (
                                    <div
                                        key={cell.day}
                                        title={`${cell.day}: ${formatDuration(cell.seconds)}${cell.books > 0 ? ` (${cell.books} book${cell.books === 1 ? '' : 's'})` : ''}`}
                                        className={`w-[10px] h-[10px] rounded-[2px] transition-colors ${intensityClass(cell.seconds)}`}
                                    />
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

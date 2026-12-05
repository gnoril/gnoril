// ============ Reader Settings ============

export interface ReaderStyle {
    fontSize: number;
    fontFamily: string;
    margin: number;
    flow: 'paginated' | 'scrolled';
    spread: 'auto' | 'none';
    lineHeight: number;
    wordSpacing: number;
    textAlign: 'left' | 'right' | 'center' | 'justify';
    layoutLocked: boolean;
    highlightRounded: boolean;
    invertColors: boolean; // PDF dark mode
}

export const DEFAULT_READER_SETTINGS: ReaderStyle = {
    fontSize: 100,
    fontFamily: 'system-ui',
    margin: 40,
    flow: 'paginated',
    spread: 'auto',
    lineHeight: 1.6,
    wordSpacing: 0,
    textAlign: 'left',
    layoutLocked: false,
    highlightRounded: true,
    invertColors: true
};

// ============ Sidebar State ============

export interface SidebarState {
    type: 'chat' | 'notes' | 'toc' | 'highlights' | 'info' | null;
    sessionId?: string | null;
    noteId?: string | null;
}

export type ViewMode = 'chat' | 'notes' | 'highlights';

// ============ Constants ============

// Color mapping for highlight styles - softer, monochromatic palette
export const COLOR_MAP: Record<string, { bg: string; text: string; name: string }> = {
    'rgba(255, 220, 120, 0.85)': { bg: 'rgb(255, 220, 120)', text: '#3a3a3a', name: 'gold' },
    'rgba(180, 220, 180, 0.85)': { bg: 'rgb(180, 220, 180)', text: '#2a3a2a', name: 'sage' },
    'rgba(180, 200, 240, 0.85)': { bg: 'rgb(180, 200, 240)', text: '#2a2a4a', name: 'blue' },
    'rgba(220, 180, 210, 0.85)': { bg: 'rgb(220, 180, 210)', text: '#3a2a3a', name: 'rose' },
    'rgba(200, 200, 200, 0.85)': { bg: 'rgb(200, 200, 200)', text: '#3a3a3a', name: 'gray' },
    // Legacy colors for backward compatibility
    'rgba(255, 255, 0, 1)': { bg: 'rgb(255, 220, 120)', text: '#3a3a3a', name: 'gold' },
    'rgba(255, 0, 0, 1)': { bg: 'rgb(220, 180, 210)', text: '#3a2a3a', name: 'rose' },
    'rgba(0, 255, 0, 1)': { bg: 'rgb(180, 220, 180)', text: '#2a3a2a', name: 'sage' },
    'rgba(0, 0, 255, 1)': { bg: 'rgb(180, 200, 240)', text: '#2a2a4a', name: 'blue' },
    'rgba(128, 0, 128, 1)': { bg: 'rgb(200, 200, 200)', text: '#3a3a3a', name: 'gray' }
};

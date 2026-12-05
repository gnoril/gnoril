import { create } from 'zustand';

// ============ UI State Store ============
// For transient UI state that doesn't need to be persisted

interface UISidebarState {
    // View mode for the sidebar
    viewMode: 'chat' | 'highlights' | 'notes';

    // Active IDs
    activeNoteId: string | null;
    showAllSessions: boolean;

    // Sidebar visibility
    isChatSidebarOpen: boolean;
    isTocSidebarOpen: boolean;
    isSettingsOpen: boolean;
    isBookInfoOpen: boolean;

    // Sidebar width
    sidebarWidth: number;

    // Actions
    setViewMode: (mode: 'chat' | 'highlights' | 'notes') => void;
    setActiveNoteId: (noteId: string | null) => void;
    setShowAllSessions: (show: boolean) => void;
    setChatSidebarOpen: (open: boolean) => void;
    setTocSidebarOpen: (open: boolean) => void;
    setSettingsOpen: (open: boolean) => void;
    setBookInfoOpen: (open: boolean) => void;
    setSidebarWidth: (width: number) => void;

    // Reset UI state (when switching books)
    resetUIState: () => void;
}

const defaultUIState = {
    viewMode: 'chat' as const,
    activeNoteId: null,
    showAllSessions: false,
    isChatSidebarOpen: false,
    isTocSidebarOpen: false,
    isSettingsOpen: false,
    isBookInfoOpen: false,
    sidebarWidth: typeof window !== 'undefined' ? window.innerWidth * 0.44 : 400,
};

export const useUIStore = create<UISidebarState>((set) => ({
    ...defaultUIState,

    setViewMode: (mode) => set((state) => ({
        viewMode: mode,
        // Clear activeNoteId when switching away from notes
        activeNoteId: mode !== 'notes' ? null : state.activeNoteId,
    })),

    setActiveNoteId: (noteId) => set({ activeNoteId: noteId }),

    setShowAllSessions: (show) => set({ showAllSessions: show }),

    setChatSidebarOpen: (open) => set({ isChatSidebarOpen: open }),

    setTocSidebarOpen: (open) => set({ isTocSidebarOpen: open }),

    setSettingsOpen: (open) => set({ isSettingsOpen: open }),

    setBookInfoOpen: (open) => set({ isBookInfoOpen: open }),

    setSidebarWidth: (width) => set({ sidebarWidth: width }),

    resetUIState: () => set(defaultUIState),
}));

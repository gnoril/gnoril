import { create } from 'zustand';

interface WindowWithEnv extends Window {
    ENV?: Record<string, string | undefined>;
    gnorilDesktop?: {
        apiBaseUrl?: string;
        platform?: string;
    };
}

// Helper to get env vars from Electron preload, window.ENV (runtime), or import.meta.env (build time/dev)
const getEnv = (key: string): string => {
    if (typeof window !== 'undefined') {
        const win = window as WindowWithEnv;
        if (key === 'VITE_API_BASE_URL' && win.gnorilDesktop?.apiBaseUrl) {
            return win.gnorilDesktop.apiBaseUrl;
        }
        if (win.ENV && win.ENV[key]) {
            return win.ENV[key] || '';
        }
    }
    return import.meta.env[key] || '';
};

export const API_BASE_URL = getEnv('VITE_API_BASE_URL').replace(/\/$/, '');

export interface User {
    id: string;
    username: string;
    email?: string;
    name?: string;
    picture?: string;
    used_tokens?: number;
    allowed_tokens?: number;
}

const DEFAULT_LOCAL_USER: User = {
    id: '11111111-1111-1111-1111-111111111111',
    username: 'Local User',
    email: 'test@example.com',
    name: 'Local User',
};

interface AuthStore {
    user: User | null;
    isLoading: boolean;
    isInitialized: boolean;
    error: string | null;

    // URLs (kept for compatibility)
    loginUrl: string;
    logoutUrl: string;

    // Actions
    checkAuth: () => Promise<void>;
    logout: () => Promise<void>;
    switchUser: () => Promise<void>;
    clearError: () => void;
}

export const useAuthStore = create<AuthStore>((set) => ({
    user: DEFAULT_LOCAL_USER,
    isLoading: false,
    isInitialized: true,
    error: null,

    loginUrl: '/',
    logoutUrl: '/',

    checkAuth: async () => {
        try {
            const response = await fetch(`${API_BASE_URL}/users/me`, {
                credentials: 'include',
            });
            if (response.ok) {
                const data = await response.json();
                set({
                    user: {
                        id: data.id || DEFAULT_LOCAL_USER.id,
                        username: data.username || data.name || DEFAULT_LOCAL_USER.username,
                        email: data.email || DEFAULT_LOCAL_USER.email,
                        name: data.username || data.name || DEFAULT_LOCAL_USER.name,
                        used_tokens: data.used_tokens,
                        allowed_tokens: data.allowed_tokens,
                    },
                    isLoading: false,
                    isInitialized: true,
                    error: null,
                });
            }
        } catch {
            // Keep default local user if backend is not yet reachable
            set({ user: DEFAULT_LOCAL_USER, isLoading: false, isInitialized: true, error: null });
        }
    },

    logout: async () => {
        // No-op in local no-auth mode
    },

    switchUser: async () => {
        // No-op in local no-auth mode
    },

    clearError: () => set({ error: null }),
}));

/**
 * Enhanced fetch wrapper for API calls
 */
export async function fetchWithAuth(
    endpoint: string,
    options: RequestInit = {}
): Promise<Response> {
    const url = endpoint.startsWith('http')
        ? endpoint
        : `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(options.headers as Record<string, string> || {}),
    };

    if (options.body instanceof FormData) {
        delete headers['Content-Type'];
    }

    const defaultOptions: RequestInit = {
        ...options,
        credentials: 'include',
        headers,
    };

    return fetch(url, defaultOptions);
}

/**
 * Redirect to login page (no-op in local no-auth mode)
 */
export function redirectToLogin(_returnTo?: string) {
    // No-op in local no-auth mode
}

/**
 * Check if user is authenticated
 */
export function isAuthenticated(): boolean {
    return useAuthStore.getState().user !== null;
}

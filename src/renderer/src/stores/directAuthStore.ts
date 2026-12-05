import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

interface SessionUser {
  id: string;
  email: string;
  name?: string;
}

interface DirectAuthState {
  user: SessionUser | null;
  isLoading: boolean;
  error: string | null;
  sessionValid: boolean;
}

interface DirectAuthActions {
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, firstName: string, lastName: string) => Promise<void>;
  logout: () => Promise<void>;
  validateSession: () => Promise<void>;
  setSessionFromCallback: (sessionId: string) => Promise<void>;
  clearError: () => void;
  clearUser: () => void;
}

const storage = createJSONStorage(() => localStorage);

export const useDirectAuthStore = create<DirectAuthState & DirectAuthActions>()(
  persist(
    (set, get) => ({
      user: null,
      isLoading: false,
      error: null,
      sessionValid: false,
      
      login: async (email: string, password: string) => {
        set({ isLoading: true, error: null });

        try {
          const response = await fetch('/api/auth/session/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ email, password }),
            credentials: 'include',
          });

          const data = await response.json();

          if (data.success) {
            set({
              user: data.user,
              isLoading: false,
              sessionValid: true,
              error: null,
            });
          } else {
            set({
              user: null,
              isLoading: false,
              sessionValid: false,
              error: data.message || 'Login failed',
            });
          }
        } catch (err) {
          set({
            user: null,
            isLoading: false,
            sessionValid: false,
            error: 'Network error. Please try again.',
          });
        }
      },

      register: async (email: string, password: string, firstName: string, lastName: string) => {
        set({ isLoading: true, error: null });

        try {
          const response = await fetch('/api/auth/session/register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              email,
              password,
              firstName,
              lastName,
            }),
            credentials: 'include',
          });

          const data = await response.json();

          if (data.success) {
            set({
              user: data.user,
              isLoading: false,
              sessionValid: true,
              error: null,
            });
          } else {
            set({
              user: null,
              isLoading: false,
              sessionValid: false,
              error: data.message || 'Registration failed',
            });
          }
        } catch (err) {
          set({
            user: null,
            isLoading: false,
            sessionValid: false,
            error: 'Network error. Please try again.',
          });
        }
      },

      logout: async () => {
        set({ isLoading: true });

        try {
          await fetch('/api/auth/session/logout', {
            method: 'POST',
            credentials: 'include',
          });

          set({
            user: null,
            isLoading: false,
            sessionValid: false,
            error: null,
          });
        } catch (err) {
          set({
            user: get().user,
            isLoading: false,
            sessionValid: get().sessionValid,
            error: 'Failed to logout. Please try again.',
          });
        }
      },

      validateSession: async () => {
        try {
          const response = await fetch('/api/auth/session/validate', {
            method: 'GET',
            credentials: 'include',
          });

          const data = await response.json();

          if (data.success && data.user) {
            set({
              user: data.user,
              isLoading: false,
              sessionValid: true,
              error: null,
            });
          } else {
            set({
              user: null,
              isLoading: false,
              sessionValid: false,
              error: 'Session expired',
            });
          }
        } catch (err) {
          set({
            user: null,
            isLoading: false,
            sessionValid: false,
            error: 'Failed to validate session',
          });
        }
      },

      setSessionFromCallback: async (_sessionId: string) => {
        try {
          const response = await fetch('/api/auth/session/validate', {
            method: 'GET',
            credentials: 'include',
          });

          const data = await response.json();

          if (data.success && data.user) {
            set({
              user: data.user,
              isLoading: false,
              sessionValid: true,
              error: null,
            });
          } else {
            set({
              user: null,
              isLoading: false,
              sessionValid: false,
              error: 'Failed to establish session',
            });
          }
        } catch (err) {
          set({
            user: null,
            isLoading: false,
            sessionValid: false,
            error: 'Failed to establish session',
          });
        }
      },

      clearError: () => {
        set({ error: null });
      },

      clearUser: () => {
        set({
          user: null,
          sessionValid: false,
          error: null,
        });
      },
    }),
    {
      name: 'direct-auth-storage',
      storage: storage,
    }
  )
);

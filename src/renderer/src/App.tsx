import { Routes, Route, Navigate } from 'react-router-dom';
import { Library, BookReader } from './pages';
import { TooltipProvider } from "@/components/ui/tooltip";
import './App.css';

import { useEffect } from 'react';
import { useAuthStore } from '@/stores/kratosAuthStore';

function App() {
  const { checkAuth } = useAuthStore();

  useEffect(() => {
    checkAuth();
    // Clear dark mode initially (handled by pages)
    document.documentElement.classList.remove('dark');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <TooltipProvider>
      <div className="app-container">
        <Routes>
            {/* Auth routes redirect straight to library */}
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/signup" element={<Navigate to="/" replace />} />
            <Route path="/verification" element={<Navigate to="/" replace />} />
            <Route path="/forgot-password" element={<Navigate to="/" replace />} />
            <Route path="/auth/token" element={<Navigate to="/" replace />} />

            {/* Dashboard / Library */}
            <Route path="/dashboard" element={<Library />} />
            <Route path="/" element={<Library />} />
            <Route path="/highlights" element={<Library />} />
            <Route path="/processing" element={<Library />} />

            {/* Book Reader */}
            <Route path="/book/:bookId/*" element={<BookReader />} />

          {/* Fallback to library */}
          <Route path="*" element={<Library />} />
        </Routes>
      </div>
    </TooltipProvider>
  );
}

export default App;

import React from 'react';
import { Navigate } from 'react-router-dom';

interface ProtectedRouteProps {
    children: React.ReactNode;
    redirectIfAuthenticated?: boolean;
    redirectTo?: string;
}

/**
 * ProtectedRoute - passes through directly in local no-auth mode.
 */
export function ProtectedRoute({
    children,
    redirectIfAuthenticated = false,
    redirectTo = '/'
}: ProtectedRouteProps) {
    if (redirectIfAuthenticated) {
        return <Navigate to={redirectTo} replace />;
    }

    return <>{children}</>;
}

/**
 * PublicRoute - Routes that are accessible to everyone
 */
export function PublicRoute({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
}

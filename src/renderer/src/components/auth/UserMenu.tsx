import React from 'react';
import { useAuthStore } from '@/stores/kratosAuthStore';
import { LogOut, User } from 'lucide-react';
import './UserMenu.css';

interface UserMenuProps {
    /** Compact mode for tight spaces */
    compact?: boolean;
}

/**
 * User menu component showing logged in user info and logout button
 */
export function UserMenu({ compact = false }: UserMenuProps) {
    const { user, logout, isLoading } = useAuthStore();

    if (isLoading || !user) {
        return null;
    }

    const handleLogout = async (e: React.MouseEvent) => {
        e.preventDefault();
        await logout();
    };

    if (compact) {
        return (
            <button
                className="user-menu user-menu--compact"
                onClick={handleLogout}
                title={`Logged in as ${user.username || user.email}`}
            >
                {user.picture ? (
                    <img
                        src={user.picture}
                        alt={user.name || user.username}
                        className="user-menu__avatar"
                    />
                ) : (
                    <div className="user-menu__avatar user-menu__avatar--placeholder">
                        <User size={16} />
                    </div>
                )}
            </button>
        );
    }

    return (
        <div className="user-menu">
            <div className="user-menu__info">
                {user.picture ? (
                    <img
                        src={user.picture}
                        alt={user.name || user.username}
                        className="user-menu__avatar"
                    />
                ) : (
                    <div className="user-menu__avatar user-menu__avatar--placeholder">
                        <User size={18} />
                    </div>
                )}
                <div className="user-menu__details">
                    <span className="user-menu__name">
                        {user.name || user.username}
                    </span>
                    {user.email && (
                        <span className="user-menu__email">{user.email}</span>
                    )}
                </div>
            </div>
            <button
                className="user-menu__logout"
                onClick={handleLogout}
                title="Sign out"
            >
                <LogOut size={18} />
                <span>Sign out</span>
            </button>
        </div>
    );
}

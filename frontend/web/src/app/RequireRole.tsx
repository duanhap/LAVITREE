import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { WORK_HOME, canOpenWorkPage, redirectFromUserArea } from '@/lib/roles';
import { useAuth, type UserRole, type CurrentUser } from '@/context/AuthContext';

export type { UserRole, CurrentUser };

/**
 * Hook tương thích ngược lấy thông tin người dùng từ AuthContext
 */
export function useCurrentUser(): { user: CurrentUser | null; isAuthenticated: boolean } {
  const { user, isAuthenticated } = useAuth();
  return { user, isAuthenticated };
}

export interface RequireRoleProps {
  allowedRoles?: UserRole[];
  children: React.ReactNode;
}

/**
 * Guard kiểm tra quyền truy cập theo vai trò người dùng (docs/spec/screens.md mục 1)
 */
export const RequireRole: React.FC<RequireRoleProps> = ({ allowedRoles, children }) => {
  const { user, isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-[300px] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    const fullPath = location.pathname + location.search;
    return <Navigate to={`/login?next=${encodeURIComponent(fullPath)}`} replace />;
  }

  if (allowedRoles && allowedRoles.length > 0) {
    const hasRole = allowedRoles.some(
      (r) => r.toUpperCase() === user.role.toUpperCase()
    );
    if (!hasRole) {
      return <Navigate to="/403" replace />;
    }
  }

  return <>{children}</>;
};

/** Khu /admin: quản trị viên mở được hết, chuyên gia chỉ mở được trang của mình (lib/roles). */
export const RequireWorkPage: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const isRoot = pathname.replace(/\/+$/, '') === '/admin';
  return (
    <RequireRole allowedRoles={['EXPERT', 'ADMIN']}>
      {user && !canOpenWorkPage(user.role, pathname) ? <Navigate to={(isRoot && WORK_HOME[user.role]) || '/403'} replace /> : children}
    </RequireRole>
  );
};

/** Khu của nông dân: chuyên gia được đưa về trang ca; khách, nông dân và quản trị viên dùng như cũ. */
export const UserArea: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const away = redirectFromUserArea(user?.role, pathname);
  return away ? <Navigate to={away} replace /> : <>{children}</>;
};

export default RequireRole;

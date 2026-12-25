/**
 * Ba vai trò của tài khoản và những trang mỗi vai trò được mở.
 * Đây chỉ để ẩn/hiện giao diện; quyền thật do máy chủ kiểm tra (Core: AuthPolicies).
 */
export type UserRole = 'ADMIN' | 'EXPERT' | 'FARMER';

export const ALL_ROLES: UserRole[] = ['FARMER', 'EXPERT', 'ADMIN'];

export const ROLE_LABELS: Record<UserRole, string> = {
  FARMER: 'Nông dân',
  EXPERT: 'Chuyên gia',
  ADMIN: 'Quản trị viên',
};

/** Vai trò lạ, thiếu hoặc sai kiểu thì coi là nông dân (ít quyền nhất). */
export function normalizeRole(raw: unknown): UserRole {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return value === 'ADMIN' || value === 'EXPERT' ? value : 'FARMER';
}

/** Trang làm việc của từng vai trò; null = không có trang riêng. */
export const WORK_HOME: Record<UserRole, string | null> = {
  FARMER: null,
  EXPERT: '/admin/escalations',
  ADMIN: '/admin',
};

/** Các trang trong khu quản trị mà chuyên gia được mở. Trang mới mặc định chỉ dành cho quản trị viên. */
const EXPERT_PAGES = ['/admin/escalations', '/admin/ingest', '/admin/knowledge', '/admin/handbook', '/admin/doses', '/admin/diseases', '/admin/images'];

export function canOpenWorkPage(role: UserRole, pathname: string): boolean {
  if (role === 'ADMIN') return true;
  if (role !== 'EXPERT') return false;
  const path = pathname.toLowerCase();
  return EXPERT_PAGES.some((page) => path === page || path.startsWith(`${page}/`));
}

/** Đăng nhập xong đi đâu: trang đang định mở, nếu không có thì chuyên gia vào thẳng trang ca của mình. */
export function pathAfterLogin(role: UserRole, next: string): string {
  if (next !== '/') return next;
  return role === 'EXPERT' ? '/admin/escalations' : '/';
}

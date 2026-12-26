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
  EXPERT: '/admin/expert',
  ADMIN: '/admin',
};

/** Các trang trong khu quản trị mà chuyên gia được mở. Trang mới mặc định chỉ dành cho quản trị viên. */
const EXPERT_PAGES = ['/admin/expert', '/admin/escalations', '/admin/ingest', '/admin/knowledge', '/admin/handbook', '/admin/doses', '/admin/supplies', '/admin/diseases', '/admin/images'];

export function canOpenWorkPage(role: UserRole, pathname: string): boolean {
  if (role === 'ADMIN') return true;
  if (role !== 'EXPERT') return false;
  const path = pathname.toLowerCase();
  return EXPERT_PAGES.some((page) => path === page || path.startsWith(`${page}/`));
}

/**
 * Chuyên gia chỉ làm việc ở khu quản trị: mở trang của nông dân (khám lá, cửa hàng, đơn hàng...) thì về trang tổng quan của mình.
 * Quản trị viên vẫn mở được để xem và thử. Bài Sổ tay để ngỏ vì chuyên gia cần xem bản nông dân đọc. null = được mở.
 */
export function redirectFromUserArea(role: UserRole | undefined, pathname: string): string | null {
  if (role !== 'EXPERT' || /^\/handbook\/[^/]+\/?$/i.test(pathname)) return null;
  return WORK_HOME.EXPERT;
}

/** Chỉ chuyên gia nhận ca, trả lời và kết luận cho nông dân; quản trị viên mở ca để xem. */
export const canHandleCases = (role: UserRole | undefined): boolean => role === 'EXPERT';

/** Đăng nhập xong đi đâu: trang đang định mở; chuyên gia chỉ vào trang làm việc của mình. */
export function pathAfterLogin(role: UserRole, next: string): string {
  if (role !== 'EXPERT') return next;
  return canOpenWorkPage(role, next.split(/[?#]/)[0]) ? next : '/admin/expert';
}

import type { UserRole } from '@/lib/roles';

/**
 * Nhóm chính của quản trị viên là việc hằng ngày và hệ thống; tri thức là việc của chuyên gia nên nằm cuối và gập lại,
 * bấm vào thì mở. Chuyên gia thấy tri thức mở sẵn như cũ.
 */
const FOLDED_FOR_ADMIN = 'Tri thức';

export function orderNavGroups<T extends { title?: string }>(groups: T[], role: UserRole): Array<T & { foldable: boolean }> {
  const marked = groups.map((g) => ({ ...g, foldable: role === 'ADMIN' && g.title === FOLDED_FOR_ADMIN }));
  return [...marked.filter((g) => !g.foldable), ...marked.filter((g) => g.foldable)];
}

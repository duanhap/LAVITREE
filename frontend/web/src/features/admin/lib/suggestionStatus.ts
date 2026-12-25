/**
 * Gợi ý vật tư từ bài báo: chuyên gia quyết định thuốc nào trị bệnh nào, quản trị viên chỉ thêm thuốc vào kho.
 * PENDING → (kho chưa có) REQUESTED → quản trị viên thêm: STOCKED, không nhập: DECLINED → chuyên gia gắn: LINKED.
 */
export type SuggestionStatus = 'PENDING' | 'REQUESTED' | 'STOCKED' | 'DECLINED' | 'LINKED' | 'ADDED' | 'DISMISSED';

export const SUGGESTION_STATUS_LABEL: Record<SuggestionStatus, string> = {
  PENDING: 'Chờ xử lý',
  REQUESTED: 'Chờ kho thêm',
  STOCKED: 'Kho đã có, chờ gắn',
  DECLINED: 'Kho không nhập',
  LINKED: 'Đã gắn thuốc',
  ADDED: 'Đã gắn thuốc',
  DISMISSED: 'Đã bỏ qua',
};

/** Một nhóm có nhiều đoạn ở nhiều trạng thái: hiện trạng thái còn việc phải làm nhất. */
const PRIORITY: SuggestionStatus[] = ['STOCKED', 'DECLINED', 'PENDING', 'REQUESTED', 'LINKED', 'ADDED', 'DISMISSED'];

export function groupStatus(statuses: string[]): SuggestionStatus {
  return PRIORITY.find((s) => statuses.includes(s)) ?? 'PENDING';
}

/** Chưa gắn cũng chưa bỏ qua. */
export const isOpenSuggestion = (status: string): boolean => ['PENDING', 'REQUESTED', 'STOCKED', 'DECLINED'].includes(status);

/** Đang chờ chuyên gia làm. */
export const waitsForExpert = (status: string): boolean => isOpenSuggestion(status) && status !== 'REQUESTED';

export type SuggestionAction = 'link' | 'request' | 'practice' | 'dismiss' | 'unlink' | 'delete' | 'stock' | 'decline';

/** Việc mỗi vai trò làm được với gợi ý; máy chủ cũng chặn theo đúng bảng này. */
export function suggestionActions(role: string | undefined, status: string, kind: string): SuggestionAction[] {
  if (role === 'ADMIN') return status === 'REQUESTED' ? ['stock', 'decline'] : [];
  if (role !== 'EXPERT') return [];
  if (status === 'LINKED' || status === 'ADDED') return ['unlink'];
  if (status === 'DISMISSED') return ['link', 'delete'];
  const actions: SuggestionAction[] = ['link'];
  // Bị từ chối vẫn nhờ lại được (admin bấm nhầm, hoặc nay đã nhập được hàng)
  if (status === 'PENDING' || status === 'DECLINED') actions.push('request');
  if (kind === 'PRACTICE') actions.push('practice');
  return [...actions, 'dismiss', 'delete'];
}

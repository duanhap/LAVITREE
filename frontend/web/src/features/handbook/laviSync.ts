/** Một con số trong bài khác với kho thuốc hoặc tài liệu đã duyệt. */
export interface DoseConflict {
  medicine: string;
  kind: 'PHI' | 'DOSE';
  in_article: string;
  elsewhere: string;
  source: string;
  source_url?: string | null;
}

/** Máy chủ từ chối đăng vì có con số khác nguồn: trả danh sách để hỏi người đăng. null = lỗi khác. */
export function doseConflictsOf(err: unknown): DoseConflict[] | null {
  const res = (err as { response?: { status?: number; data?: { code?: string; conflicts?: DoseConflict[] } } } | null)?.response;
  return res?.status === 409 && res.data?.code === 'DOSE_CONFLICT' && Array.isArray(res.data.conflicts) ? res.data.conflicts : null;
}

/** Câu báo sau khi đăng, theo việc Lavi có nhận bài mới hay chưa. */
export function publishedMessage(reindexStatus?: string): string {
  if (reindexStatus === 'accepted') return 'Đã đăng bài. Lavi học theo bài mới sau ít phút.';
  if (reindexStatus === 'failed') return 'Đã đăng bài, nhưng Lavi chưa cập nhật được. Lavi sẽ học khi có lần cập nhật sau.';
  return 'Đã đăng bài.';
}

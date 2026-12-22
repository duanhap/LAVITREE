// Nhận diện đoạn/chủ đề thuộc nhóm Kỹ thuật canh tác & Phòng ngừa (không phải bệnh hại)
export const isHealthyTopic = (diseaseName?: string, modelClass?: string): boolean => {
  const name = (diseaseName || '').toLowerCase();
  const cls = (modelClass || '').toLowerCase();
  return name.includes('khỏe mạnh') || cls.endsWith('healthy');
};

// Chuẩn hóa tên chuyên mục hiển thị thống nhất trên bộ lọc, bảng duyệt tri thức và form nhập bài
export const formatTopicLabel = (diseaseName?: string, modelClass?: string): string =>
  isHealthyTopic(diseaseName, modelClass)
    ? '🌱 Kỹ thuật canh tác & Phòng ngừa'
    : (diseaseName || modelClass || 'Bệnh hại');

/** Chuyên mục chính của bài: ưu tiên bệnh hại; "Kỹ thuật canh tác" chỉ là chính khi bài không nói bệnh nào. */
export const mainTopic = (topics: ReadonlyArray<string>): string =>
  topics.find((t) => !isHealthyTopic('', t)) ?? topics[0] ?? '';

/**
 * Danh sách chuyên mục đang chọn so với bản đã lưu (suy ra từ các đoạn trích).
 * - `replace`: còn đúng một chuyên mục khác bản lưu, lưu được cho cả bài.
 * - `per-paragraph`: nhiều chuyên mục, phải gán ở từng đoạn vì bài không tự biết đoạn nào thuộc mục nào.
 */
export const topicChange = (saved: ReadonlyArray<string>, chosen: ReadonlyArray<string>): 'none' | 'replace' | 'per-paragraph' => {
  const same = saved.length === chosen.length && saved.every((t) => chosen.includes(t));
  if (same || chosen.length === 0) return 'none';
  return chosen.length === 1 ? 'replace' : 'per-paragraph';
};

/** Chuyên mục gán sẵn cho đoạn mới tách: bệnh Admin đã chọn > bệnh AI nhận ra > mục còn lại. */
export const defaultTopic = (aiTopic: string, chosen: ReadonlyArray<string>): string => {
  if (aiTopic && chosen.includes(aiTopic)) return aiTopic;
  const main = mainTopic(chosen);
  return main && !isHealthyTopic('', main) ? main : aiTopic || main;
};

/** Chuyên mục cho một đoạn: bệnh AI nhận ra ở chính đoạn đó, miễn là cùng cây với bài (ô chọn chỉ liệt kê bệnh của cây đó). */
export const paragraphTopic = (paragraphClass: string | null | undefined, articleClass: string): string => {
  if (!paragraphClass || isHealthyTopic('', paragraphClass)) return articleClass;
  const samePlant = !articleClass || paragraphClass.split('___')[0] === articleClass.split('___')[0];
  return samePlant ? paragraphClass : articleClass;
};

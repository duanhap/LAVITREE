// Chuẩn hóa và tự động sửa lỗi bảng biểu, mã máy nội bộ cho nội dung Cẩm nang Markdown
export const normalizeHandbookMarkdown = (text: string | null | undefined, classCode?: string): string => {
  if (!text) return '';
  let md = text;

  // 1. Loại bỏ triệt để mã máy, mã dataset nội bộ nếu có
  if (classCode) {
    const escaped = classCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    md = md
      .replace(new RegExp(`\\s*\\(${escaped}\\)`, 'gi'), '')
      .replace(new RegExp(`\\s*\\[${escaped}\\]`, 'gi'), '')
      .replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '');
  }
  md = md.replace(/\s*\([A-Za-z0-9_]+___[A-Za-z0-9_]+\)/g, '');
  md = md.replace(/\b[A-Za-z0-9_]+___[A-Za-z0-9_]+\b/g, '');

  // 2. Tự động phục hồi dòng phân cách header của bảng nếu từng bị băm bởi '---' trước đó
  md = md.replace(/\|\s*(?:\|\s*)?:\s*\n+---\s*\n+\s*\|\s*:\s*\n+---\s*\n+\s*\|\s*:\s*\n+---\s*\n+\s*\|?/g, '|\n| :--- | :--- | :--- |\n');
  md = md.replace(/\|\s*(?:\|\s*)?:\s*\n+---\s*\n+\s*\|\s*:\s*\n+---\s*\n+\s*\|?/g, '|\n| :--- | :--- |\n');

  // 3. Tách các hàng của bảng bị AI dính liền trên 1 dòng bởi '||' hoặc '| |' thành '|\n|'
  md = md.replace(/\|\s*\|+/g, '|\n|');

  // 4. Xóa dòng pipe rỗng thừa nếu có
  md = md.replace(/\n\|\s*\n/g, '\n');

  // 5. Rút gọn khoảng trắng ngang (spaces, tabs), TUYỆT ĐỐI BẢO TOÀN ký tự xuống dòng \n
  md = md.replace(/[ \t]{2,}/g, ' ');

  return md.trim();
};

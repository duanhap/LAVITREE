export const CHAT_TEXT_SIZES = {
  small: { label: 'Nhỏ', css: '13px' },
  medium: { label: 'Vừa', css: '14px' },
  large: { label: 'Lớn', css: '16px' },
  xlarge: { label: 'Rất lớn', css: '18px' },
} as const;

export const CHAT_FONTS = {
  default: { label: 'Be Vietnam Pro', css: 'inherit' },
  system: { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  serif: { label: 'Times New Roman', css: '"Times New Roman", Times, serif' },
} as const;

export type ChatTextSize = keyof typeof CHAT_TEXT_SIZES;
export type ChatFont = keyof typeof CHAT_FONTS;
export interface ChatDisplay {
  size: ChatTextSize;
  font: ChatFont;
}

const STORAGE_KEY = 'lavitree_chat_display';

export function readChatDisplay(): ChatDisplay {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      size: saved.size in CHAT_TEXT_SIZES ? saved.size : 'medium',
      font: saved.font in CHAT_FONTS ? saved.font : 'default',
    };
  } catch {
    return { size: 'medium', font: 'default' };
  }
}

export function saveChatDisplay(value: ChatDisplay): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Trình duyệt chặn lưu trữ: cài đặt chỉ có tác dụng tới khi tải lại trang
  }
}

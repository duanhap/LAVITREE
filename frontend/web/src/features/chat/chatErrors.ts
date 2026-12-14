/**
 * loi-code 15 + 08: đổi lỗi hạn mức của Lavi thành câu dễ hiểu ghi ngay trong khung chat.
 * - Khách hết lượt (agent trả 429, header X-Lavi-Quota: guest-daily): mời đăng nhập để hỏi tiếp.
 * - Tài khoản hết lượt trong ngày (X-Lavi-Quota: user-daily): báo hết lượt, mai hỏi tiếp.
 * - 429 không có header (nginx chặn quá 10 lượt/phút): bảo chờ một phút.
 * Dùng cho cả HTTP và sự kiện SSE "error" có cùng mã.
 */
export type QuotaKind = 'guest-daily' | 'user-daily' | 'rate';

export interface ChatErrorView {
  text: string;
  quota: QuotaKind | null;
  needsLogin: boolean;
}

export const GUEST_QUOTA_TEXT =
  'Bạn đã dùng hết lượt hỏi miễn phí hôm nay. Đăng nhập (hoặc tạo tài khoản miễn phí) để hỏi Lavi tiếp nhé.';
export const USER_QUOTA_TEXT = 'Hôm nay bạn đã hỏi Lavi nhiều lượt nên đã hết hạn mức trong ngày. Ngày mai bạn hỏi tiếp được nhé.';
export const RATE_TEXT = 'Bạn hỏi hơi nhanh. Chờ khoảng một phút rồi gửi lại nhé.';

export function quotaKindFrom(code: string | null | undefined): QuotaKind | null {
  const c = (code || '').trim().toLowerCase();
  if (c === 'guest-daily' || c === 'guest_quota_exceeded') return 'guest-daily';
  if (c === 'user-daily' || c === 'user_quota_exceeded') return 'user-daily';
  return null;
}

export function describeQuotaError(kind: QuotaKind): ChatErrorView {
  if (kind === 'guest-daily') return { text: GUEST_QUOTA_TEXT, quota: kind, needsLogin: true };
  if (kind === 'user-daily') return { text: USER_QUOTA_TEXT, quota: kind, needsLogin: false };
  return { text: RATE_TEXT, quota: 'rate', needsLogin: false };
}

/** 429 từ agent (có header) hoặc từ nginx (không header). */
export function describeTooManyRequests(quotaHeader: string | null | undefined): ChatErrorView {
  return describeQuotaError(quotaKindFrom(quotaHeader) ?? 'rate');
}

/** Lỗi gắn kèm thông tin để khung chat hiện đúng câu và nút Đăng nhập. */
export class ChatQuotaError extends Error {
  view: ChatErrorView;
  constructor(view: ChatErrorView) {
    super(view.text);
    this.name = 'ChatQuotaError';
    this.view = view;
  }
}

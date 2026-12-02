"""Lỗi dùng chung giữa app.agent và app.mcp (tách riêng để tránh import vòng)."""


class ConversationDeletedError(Exception):
    """Phiên đã bị người dùng xóa trên Core: không được đọc lại hay ghi tiếp."""

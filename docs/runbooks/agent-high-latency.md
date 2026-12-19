# Runbook: `AgentHighLatencyP95` (warning)

**Triệu chứng:** P95 thời gian chờ chữ đầu tiên trong 15 phút vượt ngưỡng SLO (`AGENT_SLO_FIRST_TEXT_MS`, mặc định 3000 ms). Một phần nông dân chờ quá 3 s mới thấy chữ đầu tiên.

## 1. Kiểm tra
1. Tab **Giám sát**, khoảng **1h** hoặc **6h**: biểu đồ **Latency** (P50/P95/P99 so với đường SLO nét đứt) và **TTFT**.
   - TTFT P95 tăng theo → chậm nằm ở Gemini (lượt LLM đầu).
   - TTFT bình thường nhưng P95 tăng → chậm nằm ở tool hoặc các lượt LLM sau.
2. Biểu đồ **Độ trễ theo tool**: tool nào có P95 cao bất thường (`lookup_disease_knowledge` là RAG, `query_pesticide_store` / `lookup_farmer_history` đọc Core DB, `check_weather_risk` gọi OpenWeather).
3. Bấm cột/điểm bất thường trên biểu đồ Latency → tab **Danh sách trace** đã lọc đúng khung giờ, chọn bộ lọc **Chậm**. Mở vài trace, xem waterfall: pha `Thought_n` dài (Gemini), `Tool_<tên>` dài (tool), `Final_Answer` dài (sinh chữ).

## 2. Nguyên nhân hay gặp trong dự án này
- Gemini chậm hoặc đang retry do 429 / 503 (xem `GEMINI_MAX_RETRIES`, retry budget TASK-36), thường kèm tỷ lệ offline tăng.
- Core API / Postgres chậm làm `query_pesticide_store`, `lookup_farmer_history` chậm.
- RAG đang **reindex** (Admin vừa duyệt bài): ChromaDB/BM25 dựng lại ở luồng nền, `lookup_disease_knowledge` chậm hơn.
- **Response cache bị tắt** (`AGENT_RESPONSE_CACHE_ENABLED=false`) hoặc vừa bị xoá sạch sau reindex: tỷ lệ "Trúng cache" về 0.
- Prompt version mới làm agent gọi nhiều tool hơn / sinh dài hơn (so bảng theo prompt version).

## 3. Cách khôi phục
- Prompt version mới gây chậm: đổi `ACTIVE_PROMPT_VERSION` về bản trước (cơ chế TASK-11) rồi khởi động lại agent-service. Ở môi trường thật: **báo chủ dự án** đổi biến môi trường.
- Gemini chậm / 429: chờ quota hồi; nếu kéo dài, **báo chủ dự án** xem hạn mức Gemini.
- Đang reindex: chờ `GET /internal/reindex/status` báo xong (khoảng 20 s / 22 bài), theo dõi P95 hạ xuống.
- Cache tắt: bật lại `AGENT_RESPONSE_CACHE_ENABLED=true` (cần quyền cấu hình → **báo chủ dự án**).
- Core chậm: chuyển sang kiểm tra Core API / DB; **báo chủ dự án** nếu cần quyền hạ tầng.

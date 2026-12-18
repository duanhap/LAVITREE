/**
 * Giải thích ngắn bằng lời thường cho các chữ kỹ thuật trên trang quản trị.
 * Giữ tên gốc trên màn hình (giảng viên quen), thêm nút "i" để người không chuyên vẫn hiểu.
 */
export const GLOSSARY = {
  request: 'Một lượt hỏi gửi tới Lavi (một tin nhắn của nông dân).',
  slo: 'SLO là mục tiêu chất lượng tự đặt ra, ví dụ "99% lượt hỏi phải trả lời đúng và nhanh hơn ngưỡng". Đạt SLO nghĩa là hệ thống đang chạy đủ tốt.',
  sli: 'SLI là con số đo thật so với SLO: bao nhiêu % lượt hỏi đã trả lời tốt trong khoảng thời gian đang xem.',
  errorBudget:
    'Ngân sách lỗi: số lượt xấu còn được phép trước khi trượt SLO. Ví dụ SLO 99% trên 1.000 lượt thì được phép 10 lượt xấu. Còn nhiều % là an toàn.',
  burnRate:
    'Tốc độ tiêu ngân sách lỗi. 1× là đúng nhịp, tiêu hết vừa đủ cuối kỳ. 10× là đang hỏng nhanh gấp 10 lần, cần xem ngay.',
  p50: 'P50 (trung vị): một nửa số lượt hỏi nhanh hơn mức này. Cho biết tốc độ "bình thường".',
  p95: 'P95: 95% lượt hỏi nhanh hơn mức này, chỉ 5% chậm nhất vượt quá. Cho biết người dùng gặp chậm tới mức nào.',
  p99: 'P99: 99% lượt hỏi nhanh hơn mức này. Là những lượt chậm nhất, hiếm gặp.',
  latencyPercentiles:
    'P50 = tốc độ bình thường (một nửa lượt nhanh hơn). P95 = 95% lượt nhanh hơn. P99 = 99% lượt nhanh hơn, tức các lượt chậm nhất.',
  ttft: 'TTFT (thời gian tới chữ đầu tiên): từ lúc gửi câu hỏi tới lúc Lavi hiện chữ đầu tiên. Càng nhỏ người dùng càng thấy nhanh.',
  cache: 'Trúng cache: câu hỏi giống câu đã trả lời gần đây nên lấy lại câu trả lời cũ, không phải gọi Gemini, nhanh và không tốn tiền.',
  offline:
    'Dự phòng offline: khi Gemini lỗi hoặc hết lượt, Lavi trả lời từ dữ liệu có sẵn trong máy. Nông dân vẫn có câu trả lời nhưng sơ sài hơn.',
  phi: 'PHI (thời gian cách ly): số ngày phải chờ sau lần phun thuốc cuối mới được thu hoạch. Chặn PHI = Lavi từ chối gợi ý thuốc vì không đủ ngày cách ly.',
  hitl:
    'HITL (có người duyệt): phác đồ do AI đề xuất phải được chuyên gia xem và đồng ý trước khi gửi cho nông dân.',
  token:
    'Token là mẩu chữ nhỏ (khoảng 3–4 ký tự) mà Gemini dùng để đếm và tính tiền. Vào = chữ gửi đi, Ra = chữ Gemini viết, Think = phần Gemini suy nghĩ (tính giá như Ra), Cached = phần gửi lại được giảm giá.',
  cost:
    'Ước tính theo bảng giá Gemini cài trong cấu hình máy chủ (USD cho mỗi 1 triệu token). Giá Google có thể đổi: khi đổi chỉ cần sửa cấu hình, không cần sửa code.',
  toolLatency: 'Thời gian chạy của từng công cụ Lavi gọi (tra tri thức, tra kho thuốc...). Thanh dài là công cụ chậm.',
  visionP95: 'P95 của chẩn đoán ảnh: 95% lượt chẩn đoán xong nhanh hơn mức này. "Model" chỉ tính phần AI nhìn ảnh, "tổng" tính cả tải ảnh và lưu kết quả.',
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;

# loi-code/01: API giám sát qua nginx (local Docker, cùng nginx.conf với bản thật)

| Đường dẫn | Quản trị viên | Nông dân | Khách |
|---|---|---|---|
| /observability/summary?hours=24 | 200 | 403 | 401 |
| /observability/timeseries?hours=24 | 200 | 403 | 401 |
| /observability/slo | 200 | 403 | 401 |
| /observability/alerts | 200 | 403 | 401 |
| /observability/prompts | 200 | 403 | 401 |

Đường dẫn không mở ra ngoài (phải 404):

- /observability/other: 404
- /run: 404
- /internal/health: 404
- /observability/slo/../summary: 404
- Khách gửi kèm X-Internal-Key tự đặt vào /observability/slo: 401

Kết quả: ĐẠT

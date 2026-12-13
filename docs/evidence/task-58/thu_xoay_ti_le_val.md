# Ảnh xoay, ảnh dọc/ngang và TTA (PlantDoc val, 531 ảnh)

Đo ngày 13/12/2026, **chỉ trên tập val**, không dùng tập test. Không đổi model hay code dịch vụ. Model: C1_s2 (ConvNeXt-Tiny, nhánh hiện tại) và V3_s2 (ResNet-18, `24ba9b2`). Số trong ngoặc: ảnh đúng thêm / ảnh sai thêm so với cách đang dùng; p là McNemar chính xác.

| Cách đưa ảnh vào | C1 độ chính xác / macro F1 | V3 độ chính xác / macro F1 |
|---|---|---|
| Đang dùng: ép về 224×224 | 75,3 / 72,8 | 65,7 / 62,6 |
| Xoay 90° | 75,1 / 72,8 (+25/−26) | 65,7 / 61,5 |
| Xoay 180° | 75,3 / 73,0 (+16/−16) | 66,1 / 62,9 |
| Xoay 270° | 74,2 / 72,0 (+23/−29, p = 0,49) | 63,7 / 60,0 (p = 0,21) |
| Giữ tỉ lệ (cạnh ngắn 224, cắt giữa) | 75,9 / 72,7 (+15/−12) | 66,5 / 62,5 |
| Đệm vuông viền đen | 74,0 / 71,4 (+6/−13, p = 0,17) | 63,7 / 59,9 |
| Cắt thành ảnh dọc 3:4, ép | 73,1 / 69,4 (+18/−30, p = 0,11) | 66,9 / 62,9 |
| Ảnh dọc 3:4, giữ tỉ lệ | 74,4 / 70,9 | 68,7 / 65,5 |
| Ảnh dọc 3:4, đệm vuông | 74,2 / 71,0 | 62,9 / 58,6 |
| Cắt thành ảnh ngang 4:3, ép | 74,8 / 71,6 | 67,6 / 64,4 |
| Ảnh ngang 4:3, giữ tỉ lệ | 74,6 / 71,0 | 67,0 / 63,5 |
| Ảnh ngang 4:3, đệm vuông | 73,4 / 69,7 | 62,1 / 59,0 |
| TTA: gốc + lật ngang | 75,5 / 72,9 (+6/−5) | 66,9 / 63,5 |
| TTA: gốc + lật ngang + lật dọc | **77,0 / 74,9** (+12/−3, p = 0,035) | 68,2 / 64,5 (+23/−10, p = 0,035) |

Độ trễ CPU máy phát triển, không bản đồ nhiệt, trung vị 30 lượt: C1 66 ms (1 ảnh), 117 ms (2), 163 ms (3); V3 23 / 40 / 55 ms.

- Xoay 90°, 180°, 270° gần như không đổi kết quả với C1 (chênh trong khoảng ngẫu nhiên).
- Cách ép về hình vuông không làm hại rõ rệt; giữ tỉ lệ hay đệm vuông không tốt hơn.
- TTA 3 ảnh tăng khoảng 1,7 điểm nhưng chậm khoảng 2,5 lần. Cấu hình này được chọn sau khi xem val nên con số lạc quan.
- 3/531 ảnh val có thẻ EXIF xoay. Web (`prepare-image.ts`) và Android (`ImagePreparation.kt`) đều xoay điểm ảnh theo EXIF rồi bỏ thẻ trước khi gửi.

# TASK-72: Đính kèm ngữ cảnh `@` theo từng tin nhắn, gọn Hồ sơ vườn và Lịch Agenda dễ đọc

* **Trạng thái**: `[x]` Hoàn tất cài đặt, build & kiểm thử UI trên Docker cô lập (`lavi72`), 15/12/2026
* **Nhánh Git**: `feat/task-72-chat-context-careplan-ux` (từ `origin/main` `aefb63c`)
* **Worktree**: `D:\PTIT Do An\LAVITREE` (chạy Docker cô lập `-p lavi72` tại `http://localhost:3172`, không đụng worktree Claude `LAVITREE-expert` / `LAVITREE-fix-plan`)
* **Bằng chứng UI**: `tasks/sprint-04/evidence/task-72/`
  - `01-agenda-desktop.png`: Khung Kế hoạch mặc định (Agenda gom nhóm theo ngày) + nút `Vườn` trên header
  - `02-mention-picker.png`: Gõ `@` mở popover chọn Kế hoạch / Việc sắp tới / Bệnh từ Sổ tay
  - `03a-chip-in-composer.png` & `03b-chip-sent-and-cleared.png`: Gắn chip `@` trong ô nhập, gửi kèm trong bong bóng user và tự xóa khỏi ô nhập ở lượt tiếp theo
  - `04-garden-dialog.png`: Dialog Hồ sơ vườn mặc định tách riêng
  - `05-full-calendar-modal.png`: Modal Lịch tuần đầy đủ (7 cột × 3 buổi)
  - `06-plans-cards-view.png`: Danh sách Theo kế hoạch gọn gàng
  - `07-handbook-chip-desktop.png`: Mở từ Sổ tay (`?class_code=...`) gắn `@Bệnh phấn trắng anh đào` bằng tiếng Việt
  - `08-chat-mobile.png` & `09-agenda-mobile.png`: Kiểm tra responsive trên 390×800px

## Vấn đề cần xử lý
1. **Ngữ cảnh dính cứng suốt phiên**: Kéo kế hoạch vào chat, chọn bước hoặc mở từ Sổ tay/Chẩn đoán làm hiện cố định thanh `"Đang hỏi về: ..."` / `"Ngữ cảnh bệnh đang hỏi: ..."` ở mọi lượt sau. Khi người dùng hỏi sang cây/bệnh khác vẫn bị dính ngữ cảnh cũ.
2. **Hồ sơ vườn và Kế hoạch chồng chéo**: Khung bên phải phải chia 2 tab (`Kế hoạch` | `Vườn của tôi`) chật hẹp, lại khóa ô ở tab Vườn khi đang chọn kế hoạch gây rối.
3. **Lịch tuần trong khung chat quá chật**: Bảng 7 cột (`T2..CN`) × 3 buổi nhồi vào khung phải ~360px làm chữ bị cắt, lặp thông tin và khó theo dõi.

## Giải pháp triển khai
1. **Cơ chế thẻ `@đính_kèm` theo từng lượt chat (per-turn `@` context chips)**:
   - Thay thanh banner dính cứng bằng dải thẻ `@` ngay trong khung soạn tin nhắn (hỗ trợ `@Kế hoạch`, `@Bước`, `@Bệnh / Sổ tay`, có nút `×` xóa nhanh).
   - Gõ `@` trong ô nhập hoặc bấm nút `@ Đính kèm` mở popover tìm nhanh Kế hoạch / Bước sắp tới / Bệnh từ Sổ tay để chèn chip.
   - Kéo thả kế hoạch/bước vào chat hoặc đi từ Sổ tay/Kết quả khám (`/chat?class_code=...`, `/chat?plan=...`) cũng gắn vào dải chip của lượt đang soạn.
   - Khi gửi tin nhắn: thẻ `@` đi kèm đúng tin nhắn vừa gửi (hiển thị badge gọn trong bong bóng user), đồng thời **xóa sạch khỏi khung soạn** để câu tiếp theo không bị dính ngữ cảnh cũ.
   - Phía `agent-service`: tránh tự gắn kế hoạch cũ của cây khác khi người dùng chuyển sang hỏi bệnh/cây khác không có `@` đính kèm.
2. **Tách gọn "Hồ sơ vườn mặc định" khỏi khung Kế hoạch**:
   - Khung phải tập trung 100% cho **Kế hoạch chăm vườn** (không chia 2 tab tranh chỗ).
   - **Hồ sơ vườn mặc định** mở qua nút gọn trên thanh tiêu đề của khung Kế hoạch (dùng Dialog gọn rõ ràng, không khóa/đè lên kế hoạch riêng).
3. **Lịch chăm sóc dạng Agenda theo ngày + Modal Lịch tuần lớn**:
   - Mặc định trong khung bên phải: **Lịch sắp tới (Agenda)** gom nhóm theo từng ngày có việc, đầu ngày chỉ hiện **1 dòng thời tiết tóm tắt** và các dấu mốc Thu hoạch / Hạn cuối phun; mỗi bước có checkbox hoàn thành nhanh, pill màu tên kế hoạch gọn, và nút **`@ Hỏi`** đính kèm thẳng vào chat.
   - Nút **`Lịch tuần lớn`** mở Modal rộng (`max-w-5xl`) hiển thị bảng lưới 7 cột đầy đủ không bị chật chữ, giữ nguyên kéo thả dời ngày và chi tiết thời tiết từng buổi.

## Tiêu chí đạt
- `npx tsc --noEmit` và `npm run build` trong `frontend/web` đạt 0 lỗi.
- `pytest` các bộ test liên quan trong `backend/agent-service` đạt 100%.
- Dựng Docker cô lập (`-p lavi72`) thành công, kiểm tra trực quan + chụp ảnh tại `1366px` và `390px`:
  - Khung chat với menu gõ `@` và thẻ `@chip` trên ô nhập + trong bong bóng tin nhắn đã gửi (và tự clear sau khi gửi).
  - Khung Kế hoạch với Agenda theo ngày thoáng sạch + Dialog Hồ sơ vườn + Modal Lịch tuần lớn.

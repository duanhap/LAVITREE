# TASK-72: Đính kèm ngữ cảnh `@` theo từng tin nhắn, gọn Hồ sơ vườn và Lịch Agenda dễ đọc

* **Trạng thái**: `[~]` **Đã sửa xong 72-1 → 72-6 (chờ nghiệm thu lại; chưa push, chưa mở PR).**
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

---

## Nghiệm thu (Claude, 15/12/2026 20:04, commit `0a21a00` + bản đang gộp `main`)

**Kết quả: CHƯA ĐẠT.** Lỗi P0 báo lúc chiều chưa được sửa (`plan_autoattach.py` vẫn là bản 16:38). Nhánh chưa gộp xong `main`, chưa có PR.

### Đã ổn, không sửa lại
- Thẻ `@` theo từng câu, lịch theo ngày, cửa sổ Hồ sơ vườn, Lịch tuần lớn.
- Sau khi gộp vẫn còn khung chuyên gia (TASK-71), 4 câu gợi ý và giọng đọc. Web 196 test, `tsc`, build đạt. 6 bộ test Lavi: 177/177.

### Phải sửa trước khi mở PR
**72-1 (P0, an toàn). Nhận nhầm "cây khác", mất ngày hái.** Chỗ lỗi: `backend/agent-service/app/agent/plan_autoattach.py`, `_KNOWN_CROPS`, `message_mentions_other_crop`, và nhánh `switched_crop` trong `react_agent.py`.
- Nguyên nhân: so tên cây sau khi bỏ dấu. "nhỏ, nhớ, nhổ" thành "nho"; "cảm ơn" thành "cam"; "tạo" thành "tao"; "lứa, lựa" thành "lua"; "đảo" thành "dao".
- Thử: 1 kế hoạch cà chua còn 3 ngày hái, số ngày ở hồ sơ vườn là 30. Các câu "cây còn nhỏ thì phun thuốc gì", "cảm ơn, vậy giờ phun thuốc gì", "lứa này phun thuốc gì" đều bị tính **30 ngày** (bản `main` tính đúng 3). Thuốc cách ly 7 hoặc 14 ngày sẽ không bị chặn.
- Sửa:
  1. So tên cây **còn dấu** trước ("nho" khác "nhỏ", "cam" khác "cảm").
  2. Câu gõ không dấu: chỉ nhận tên cây dễ nhầm (nho, cam, tao, dao, lua, ot, ngo, bap) khi ngay trước nó là "cay", "vuon", "ruong", "giong", "trai", "qua".
  3. Không chắc thì **giữ kế hoạch và lấy số ngày nhỏ hơn**. Không được vì nhận nhầm mà dùng số ngày lớn hơn.
- Test phải thêm: các câu trên (kỳ vọng 3 ngày, vẫn gắn kế hoạch), và câu đúng là cây khác: "cây nho bị mốc", "vườn cam vàng lá", "khoai tây phun gì", "cay nho bi moc" (kỳ vọng không gắn kế hoạch cà chua).

**72-2 (P1). Hoàn tất gộp `main`.** `ChatPage.tsx` vẫn ở trạng thái xung đột chưa đánh dấu xong (file đã hết dấu `<<<<<<<`). `git add` file đó rồi commit gộp. Không dùng `checkout --ours/--theirs` cho cả file.

### Nên sửa, nhanh
- **72-3 (P2)**: gõ `@cà chua` có dấu cách thì ô gợi ý đóng lại. Cho phép dấu cách.
- **72-4 (P2)**: thêm test web cho `mergeChatAttachment` và `findTrailingMentionQuery`.
- **72-5 (P2)**: đã bỏ nút điền nhanh địa điểm của kế hoạch (`onFillPlanLocation`). Xác nhận vẫn sửa được địa điểm trong cửa sổ sửa kế hoạch.
- **72-6 (ghi giới hạn)**: thẻ `@` của tin đã gửi không lưu lên máy chủ, mở ở máy khác sẽ không thấy.

### Về test bị "treo"
`test_stream_final_answer_carries_the_field` **không treo do code**: chạy riêng trên máy này đạt, mất 8 giây vì chờ Core không có mặt. Toàn bộ test Lavi mất khoảng 5 đến 8 phút. Chạy trong `backend/agent-service`:
```
python -m pytest -q test_lavi_dates_harvest.py test_task38_care_plan_context.py test_plan_intent.py test_task71_expert_review.py test_tts_long.py test_follow_up_questions.py
```
Sáu bộ này mất khoảng 30 giây. Hai lỗi có sẵn trên `main`, bỏ qua: `test_task34_eval_contracts` (danh sách nguồn) và `test_task41_real_streaming::test_09` (đo thời gian, hỏng khi không có Core).

### Sửa xong (đã ghi nhận, chờ nghiệm thu lại)
- **72-1 (P0)** — commit `702f200`:
  - `backend/agent-service/app/agent/plan_autoattach.py`: so khớp tên cây còn dấu trước (`_norm_keep_accents`, `_KNOWN_CROP_PAIRS`), chỉ áp dụng so khớp không dấu với tiền tố ngữ cảnh (`cay`, `vuon`, `ruong`, `giong`, `trai`, `qua`) cho nhóm tên ngắn dễ nhầm (`nho`, `cam`, `tao`, `dao`, `lua`, `ot`, `ngo`, `bap`); không chắc thì giữ nguyên kế hoạch.
  - `backend/agent-service/app/agent/react_agent.py`: tách `switched_session_disease` và `switched_crop` theo `care_plan` hiện chọn để không làm rơi `days_to_harvest` nhỏ hơn của kế hoạch vừa gắn.
  - `backend/agent-service/test_lavi_dates_harvest.py`: bổ sung test giữ kế hoạch 3 ngày (vượt hồ sơ vườn 30 ngày) cho *"cây còn nhỏ thì phun thuốc gì"*, *"cảm ơn, vậy giờ phun thuốc gì"*, *"lứa này phun thuốc gì"* (và các biến thể không dấu/dễ nhầm) + test không gắn kế hoạch cà chua cho *"cây nho bị mốc"*, *"vườn cam vàng lá"*, *"khoai tây phun gì"*, *"cay nho bi moc"*.
- **72-2 (P1)** — commit `32cf66c`:
  - Hoàn tất merge `origin/main` (`e41c85b`) với `frontend/web/src/pages/ChatPage.tsx` đã xử lý xung đột giữ đủ khung hỏi chuyên gia (TASK-71), 4 câu hỏi gợi ý và nút nghe giọng đọc.
- **72-3 & 72-4 (P2)** — commit `0fd70fb`:
  - `frontend/web/src/features/chat/chatMentions.ts` & `ChatMentionPicker.tsx`: sửa `findTrailingMentionQuery` cho phép dấu cách (`@cà chua`, `@mốc sương cà chua`), chặn email, xuống dòng và giới hạn 40 ký tự.
  - `frontend/web/src/features/chat/__tests__/chatMentions.test.mjs` & `frontend/web/package.json`: thêm unit test cho `findTrailingMentionQuery` và `mergeChatAttachment`.
- **72-5 (P2)** — đã xác nhận bằng mã nguồn: `CarePlanEditor.tsx` (`LocationSelect` `#cp-location`, gửi `location` / `clear_location`) và nút sửa từ `CarePlanCard.tsx` (`onEdit`) vẫn hoạt động đầy đủ trong cửa sổ sửa kế hoạch.
- **72-6 (giới hạn đã biết)**: thẻ `@` đính kèm trên tin nhắn người dùng đã gửi hiện chỉ lưu ở state phía client/phiên trình duyệt, chưa lưu lên máy chủ nên mở lại ở máy/trình duyệt khác sẽ không hiển thị badge `@` ở tin nhắn cũ.

### Kết quả kiểm thử sau sửa
- `backend/agent-service` (`python -m pytest -q test_lavi_dates_harvest.py test_task38_care_plan_context.py test_plan_intent.py test_task71_expert_review.py test_tts_long.py test_follow_up_questions.py`): **194 passed** (17.71s).
- `frontend/web` (`npm test`): **199 passed, 0 failed** (gồm `chatMentions.test.mjs`, `followUps.test.mjs`, `ttsStream.test.mjs`, `thread.test.mjs`).
- `frontend/web` (`npx tsc --noEmit` & `npm run build`): **0 lỗi** (`✓ built in 29.09s`).
- `backend/core-api` (`dotnet test Lavitree.sln -v minimal`): **188 passed, 0 failed, 0 skipped**.
- Chưa push, chưa mở PR.

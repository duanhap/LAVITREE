# TASK-74: Một nơi duy nhất để chat với chuyên gia

* **Trạng thái**: `[ ]` Người dùng đã duyệt **Phần 1** (15/12/2026), giao Gemini. Chỉ bắt đầu sau khi PR #135 đã merge. Phần 2 chưa duyệt, không làm.
* **Nguồn**: góp ý của người dùng 15/12, Claude đã thử thật trên bản local cả hai phía.
* **Nhánh**: tạo mới từ `main` **sau khi PR #135 đã merge**, tên `feat/task-74-expert-inbox`.
* **Hạn**: Phần 1 trước 17/12 nếu kịp. Phần 2 sau khi nộp.

## Hiện trạng
Chat hai chiều đã chạy được: nông dân và admin nhắn qua lại 4 tin, số đỏ hiện đúng. Admin có danh sách chung "Tất cả ca tư vấn". Nhưng phía nông dân chưa dùng được như một hộp chat:

| Vấn đề | Thấy khi thử |
|---|---|
| Không có ô chat ở trang tư vấn | `/consultations` chỉ là danh sách, không có ô nhập tin |
| Mỗi ca nằm một nơi | Bấm ca khám thì sang cửa sổ Lịch sử khám, bấm ca chat thì sang trang Lavi |
| Khung chat bị chôn | Nằm giữa hồ sơ bệnh án dài. Ở 390 px ô nhập ở y=783 trên màn 844, gần như bị che |
| Không chủ động hỏi được | Phải khám ảnh hoặc có câu trả lời về thuốc của Lavi rồi mới có chat |
| Khó tìm | Menu chính không có. Vào qua ảnh đại diện, trang chủ hoặc Vườn của tôi |
| Thông báo sai | Chuyên gia đã nhắn 2 tin, hồ sơ vẫn ghi "Đang chờ chuyên gia thẩm định và phản hồi..." |
| Tên người trả lời lạ | Hiện "Hệ thống Quản trị LAVITREE", người trồng tưởng là máy trả lời |

## Phần 1: gom về một màn hình (chỉ sửa web, không đổi cơ sở dữ liệu)
1. `/consultations` thành hộp chat. Máy tính: danh sách ca bên trái, đoạn chat bên phải. Điện thoại: danh sách, bấm vào thì mở chat toàn màn hình, có nút quay lại.
2. Chat mở **ngay tại trang này** cho cả ca khám và câu hỏi với Lavi. Dùng lại `ExpertThreadPanel` (đã nhận cả `diagnosisId` và `approvalId`), không viết khung chat mới. Đầu đoạn chat có ảnh nhỏ, tên bệnh và link "Xem hồ sơ ca này".
3. Ô nhập tin luôn thấy ở đáy màn hình, cả khi bàn phím điện thoại mở. Không bị menu dưới che.
4. Địa chỉ `/consultations?thread=<mã>` mở đúng đoạn chat. Thông báo và số đỏ dẫn về đây. Link cũ vẫn chạy.
5. Nút "Hỏi chuyên gia" ở trang này: chọn một ca khám đã có hoặc khám ảnh mới. Dùng cách gửi có sẵn.
6. Đặt tên dễ hiểu là "Chat với chuyên gia". Thêm lối vào rõ ở trang Trợ lý (hai nút "Lavi (AI)" và "Chuyên gia (người thật)"), giữ menu 5 mục.
7. Sửa câu "Đang chờ chuyên gia": đã có tin của chuyên gia thì ghi "Chuyên gia đang trao đổi với bạn".
8. Tên hiển thị là "Chuyên gia Lavitree" khi tài khoản trả lời là tài khoản hệ thống. Không bịa tên kỹ sư. Ghi rõ "Chuyên gia trả lời khi có mặt, không phải hỗ trợ khẩn cấp".

## Phần 2: hỏi không cần ảnh (sau 17/12, có đổi cơ sở dữ liệu)
Mỗi nông dân có một đoạn "Hỏi chung". Ràng buộc `CK_ExpertThreads_OneCase` hiện bắt mỗi đoạn chat phải gắn đúng một ca, nên phải đổi ràng buộc, thêm ràng buộc mỗi người tối đa một đoạn chung, và rà mọi chỗ giả định `PlanApproval` có giá trị (như `PlanApproval!.UserQuestion`).

## Vì sao không trộn mọi ca vào một dòng tin duy nhất
Vườn có nhiều cây, nhiều bệnh. Trộn hết thì "cứ phun tiếp đi" không biết là cho cây nào, dễ phun nhầm thuốc. Một màn hình chung nhưng mỗi ca một đoạn chat thì vừa dễ tìm vừa an toàn, và kết luận vẫn gắn đúng hồ sơ.

## Đạt khi
- Nông dân và admin nhắn qua lại 3 lượt trên một ca khám và một câu hỏi với Lavi mà nông dân **không rời** `/consultations`.
- Từ trang chủ tới ô nhập tin: nhiều nhất 2 lần bấm.
- Ô nhập thấy trọn ở 1366x768, 390x844, 360x800.
- Đọc xong thì số đỏ giảm. Tài khoản khác mở mã của mình nhận 404.
- Test web, `tsc`, build đạt. Có ảnh trước và sau trong `evidence/task-74/`.

## Kết quả thực hiện Phần 1 (nhánh `feat/task-74-expert-inbox`, chỉ sửa Web, không đổi DB)
- **Giao diện `/consultations` (`ConsultationsPage.tsx`, `ExpertThreadPanel.tsx`, `ThreadListRow.tsx`, `AppShell.tsx`)**:
  - Máy tính (`>= md`): bố cục 2 cột — danh sách ca bên trái, `ExpertThreadPanel` (`fillHeight`) bên phải cho cả ca khám ảnh và câu hỏi với Lavi, không rời trang `/consultations`.
  - Điện thoại (`< md`): màn hình danh sách; bấm vào mở `/consultations?thread=<id>` toàn màn hình với nút `Quay lại`, ẩn thanh điều hướng dưới khi đang mở đoạn chat để ô nhập ghim trọn ở đáy màn hình, không bị che khi bàn phím mở.
  - Đầu đoạn chat hiển thị ảnh nhỏ (hoặc biểu tượng), tên ca/bệnh, link `"Xem hồ sơ ca này"` và ghi chú *"Chuyên gia trả lời khi có mặt, không phải hỗ trợ khẩn cấp."*
  - Nút `"Hỏi chuyên gia"` cho phép chọn ca khám gần đây (`POST /api/v1/diagnose/{id}/request-expert`) hoặc chụp ảnh lá mới (`/`).
- **Lối vào, tên gọi & trạng thái (`ChatPage.tsx`, `HistoryPage.tsx`, `AccountPage.tsx`, `GardenPage.tsx`, `HomeGardenSummary.tsx`, `thread.ts`)**:
  - Đổi tên hiển thị thành `"Chat với chuyên gia"`; thêm cặp nút `"Lavi (AI)"` / `"Chuyên gia (người thật)"` ở đầu trang `/chat` (giữ nguyên menu 5 mục).
  - `formatExpertSenderName`: hiển thị `"Chuyên gia Lavitree"` thay cho `"Hệ thống Quản trị LAVITREE"`.
  - `expertWaitBannerText` + `onStatusChange` trên `ExpertThreadPanel`: đổi `"Đang chờ chuyên gia..."` sang `"Chuyên gia đang trao đổi với bạn"` khi chuyên gia đã phản hồi.
- **Kiểm thử & bằng chứng**:
  - Web (`npm run build` / `tsc` + `npm test`): `0` lỗi build; `204/204` test pass (bao gồm test mới trong `src/features/expert/__tests__/thread.test.mjs`).
  - Nghiệm thu thực tế trên Chrome + Postgres 16 Docker cục bộ: 1 bấm từ Trang chủ tới ô nhập tin; nhắn qua lại 3 lượt (4 tin) trên cả ca khám ảnh và câu hỏi Lavi ngay tại `/consultations`; số đỏ giảm từ `2` về `0` sau khi đọc; tài khoản khác gọi thread nhận `404`; ô nhập hiện trọn ở `1366x768`, `390x844` và `360x800`.
  - Ảnh bằng chứng lưu tại `tasks/sprint-04/evidence/task-74/`: `consultations-desktop-1366.png`, `chat-switch-1366.png`, `consultations-mobile-list-390.png`, `consultations-mobile-chat-390.png`, `consultations-mobile-chat-360.png`.

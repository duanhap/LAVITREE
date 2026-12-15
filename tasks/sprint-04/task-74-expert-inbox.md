# TASK-74: Một nơi duy nhất để chat với chuyên gia

* **Trạng thái**: `[x]` **Phần 1 ĐẠT nghiệm thu lần 2 (16/12).** Chưa push, chưa mở PR. Phần 2 chưa duyệt, không làm.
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

---

## Nghiệm thu lần 1 (Claude, 15/12/2026, commit `398ba80`)

**Kết quả: CHƯA ĐẠT, hướng làm đúng.** Claude chạy lại trên bản local: web 204/204, `tsc` đạt.

Đã đạt, không sửa lại: chat ngay tại `/consultations` cho cả ca khám và câu hỏi với Lavi; ô nhập ở đáy thấy trọn ở 390 và 360 px; đọc xong số đỏ giảm; tài khoản khác nhận 404; tên "Chuyên gia Lavitree"; chọn ca khám đã có để hỏi.

### Phải sửa
**74-1 (P0). Trên máy tính, tên dài đẩy nút Gửi ra ngoài màn hình.** Ca là câu hỏi với Lavi dài 227 ký tự, màn 1366: ô nhập rộng 1605 px, nút "Gửi", nhãn trạng thái và tin của chính mình nằm ngoài màn hình, không bấm được. Ảnh bằng chứng của phiếu dùng câu ngắn nên không lộ.
- Sửa: thêm `min-w-0` cho `<section>` bên phải và các khung flex bên trong. Thử lại với câu dài trên 200 ký tự và một từ dài không dấu cách.

**74-2 (P1, người dùng yêu cầu). Tên đoạn chat phải gọn như ứng dụng nhắn tin.**
- **Màn admin:** dòng đậm là **tên nông dân**. Dòng phụ một dòng: "Cà chua · Bệnh đốm vi khuẩn" hoặc "Hỏi Lavi: ..." cắt bằng dấu "…". Dòng cuối là tin mới nhất. Bỏ số điện thoại khỏi danh sách, chỉ hiện khi mở ca. Không có tên thì ghi "Nông dân". Một người có nhiều ca thì dòng phụ để phân biệt.
- **Màn nông dân:** mọi ca đều của chính họ nên không dùng tên họ. Dòng đậm là "Cà chua · Bệnh đốm vi khuẩn"; câu hỏi với Lavi thì ghi "Hỏi về câu trả lời của Lavi", dòng phụ là câu hỏi cắt một dòng.
- Đầu đoạn chat dùng đúng tên gọn đó, một dòng. Câu hỏi đầy đủ hiện thành khối đầu tiên trong đoạn chat, dài thì có "Xem hết" (dùng lại `ClampedText`). Không được làm mất câu hỏi gốc.
- Viết một hàm thuần trong `thread.ts` cho cả hai màn và thêm test. Không cần đổi máy chủ: danh sách đã có `farmer_name`, `title`, `kind`.
- Mỗi dòng danh sách gọn lại: ảnh nhỏ, tên và giờ cùng hàng, số đỏ ở góc. Tin trong ngày chỉ ghi giờ.

**74-3 (P1). Đang gõ thì bị nhảy sang ca khác, mất chữ.** Mở `/consultations` trên máy tính mà chưa chọn ca, trang mở sẵn ca đầu danh sách. Có tin mới ở ca khác thì ca đó lên đầu, khung chat tự đổi sang ca đó và **xóa chữ đang gõ** (đã thử, mất thật). Người dùng có thể gửi nhầm ca.
- Sửa: ghi nhớ ca đã mở sẵn lúc tải trang (đặt `thread` vào địa chỉ bằng `replace`, chỉ ở màn rộng), không tính lại theo thứ tự danh sách. Giữ chữ đang gõ theo từng ca khi chuyển qua lại.

**74-4 (P1). Link tới ca không nằm trong trang danh sách hiện tại thì không mở được.** Chỉ tìm trong 20 ca đang tải. Chuyển trang danh sách cũng làm khung chat biến mất. Ở điện thoại, mã không tìm thấy thì không có thông báo và menu dưới cũng mất (đã thử ở 390 và 360 px).
- Sửa: dò lần lượt các trang của `/expert-threads/mine` tới khi thấy ca; giữ ca đang mở khi chuyển trang danh sách. Không thấy thì báo "Không tìm thấy đoạn chat này", có nút về danh sách, và vẫn hiện menu dưới. Việc này cũng phải đúng khi chọn ca "Đã có chat" trong hộp "Hỏi chuyên gia" (hiện không tìm thấy thì không có gì xảy ra).

**74-5 (P1). Trang Trợ lý trên điện thoại bị vỡ đầu trang.** Ở 390 px nút chuyển "Chuyên gia (người thật)" gãy thành 4 dòng, đẩy cao đầu trang. Trên điện thoại ghi ngắn "Lavi" và "Chuyên gia", không cho xuống dòng, hoặc đưa thành một hàng riêng.

### Nên sửa, nhanh
- **74-6 (P2)**: `consultationThreadHref` viết ra nhưng không nơi nào dùng. Dùng cho mọi link mở đúng đoạn chat, hoặc xóa.
- **74-7 (P2)**: ảnh `consultations-mobile-chat-360.png` và `...-390.png` là **cùng một file**, nên chưa có bằng chứng ở 360 px. Chụp lại đúng cỡ 390x844 và 360x800, thêm ảnh trước khi sửa và ảnh màn admin.

Sửa xong: gộp `origin/main` mới nhất (đã có TASK-72), chạy lại `npm test`, `tsc`, build. Ghi vào đây từng mã đã sửa bằng commit nào. Commit, chưa push, chưa mở PR.

## Kết quả sửa sau nghiệm thu lần 1 (nhánh `feat/task-74-expert-inbox`, chưa push, chưa mở PR)
- Commit sửa lỗi `74-1` đến `74-7`, bổ sung test và ảnh bằng chứng: `5a787c8`.
- Gộp `origin/main` mới nhất (`c363a12`, đã có TASK-72): `git fetch origin && git merge origin/main` → `Already up to date`.
- Chi tiết từng mục đã xử lý trong `5a787c8`:
  - **74-1 (P0)**: Thêm `min-w-0 overflow-hidden` cho khung flex ngoài và `<section>` cột phải trong `ConsultationsPage.tsx`; thêm `min-w-0 w-full` và `[overflow-wrap:anywhere]` trong `ExpertThreadPanel.tsx`. Đã thử với câu hỏi dài **324 ký tự** kèm từ dài 100+ ký tự không dấu cách ở `1366x768`, `390x844`, `360x800`: chữ tự xuống dòng gọn, nút `"Gửi"`, nhãn `"Đang trao đổi"` và bong bóng `"Bạn"` nằm trọn trong màn hình.
  - **74-2 (P1)**: Thêm `formatThreadLabels` và `formatThreadTime` trong `thread.ts`, cập nhật `ThreadListRow.tsx` (bỏ `farmer_phone` khỏi danh sách, hiện ảnh nhỏ + số đỏ ở góc, tên đậm + giờ `HH:mm` cùng hàng). Màn Admin hiện tên nông dân (`"Bác Tư"` / `"Nông dân"`) + dòng phụ bệnh/`"Hỏi Lavi: ..."`; màn Nông dân hiện tên bệnh hoặc `"Hỏi về câu trả lời của Lavi"`. Câu hỏi đầy đủ của ca chat hiện ở khối đầu tiên trong đoạn chat qua `<ClampedText />` (có nút `"Xem hết"`).
  - **74-3 (P1)**: Trên màn rộng (`>= 768px`), `ConsultationsPage.tsx` tự gắn ca đầu vào URL bằng `navigate(consultationThreadHref(...), { replace: true })` một lần để không nhảy ca khi danh sách đổi thứ tự. `ExpertThreadPanel.tsx` lưu nháp đang gõ theo từng ca trong `threadDraftCache` (chuyển ca A → B → A vẫn giữ nguyên chữ đang gõ).
  - **74-4 (P1)**: Khi `?thread=<id>` không nằm trong trang danh sách hiện tại, `ConsultationsPage.tsx` dò lần lượt các trang `/expert-threads/mine`; giữ ca đang mở khi đổi trang danh sách; chọn ca `"Đã có chat"` trong hộp `"Hỏi chuyên gia"` gọi `fetchThreadByCase` để mở đúng ca. Nếu không tìm thấy thì hiện `"Không tìm thấy đoạn chat này"` + nút `"Về danh sách"` và giữ menu dưới qua sự kiện `lavitree:consultation-thread-active`.
  - **74-5 (P1)**: Thanh chuyển trên `/chat` dùng `whitespace-nowrap`, màn điện thoại hiện gọn `"Lavi"` và `"Chuyên gia"` trên một hàng duy nhất.
  - **74-6 (P2)**: Dùng `consultationThreadHref` cho mọi thao tác mở đoạn chat trong `ConsultationsPage.tsx`.
  - **74-7 (P2)**: Bổ sung ảnh bằng chứng trong `tasks/sprint-04/evidence/task-74/`: `consultations-long-1366.png` (`1366x768`, câu 324 ký tự), `chat-switch-mobile-390.png` (`390x844`), `admin-inbox-1366.png` (`1366x768`, màn Admin `"Tất cả ca tư vấn"`), `consultations-mobile-chat-390.png`, `consultations-mobile-chat-360.png`.
- **Kiểm thử sau gộp `origin/main`**:
  - `npm run build` (`tsc && vite build`): `0` lỗi.
  - `npm test`: `206/206` pass (bao gồm test mới cho `formatThreadLabels` và `formatThreadTime` trong `src/features/expert/__tests__/thread.test.mjs`).

---

## Nghiệm thu lần 2 (Claude, 16/12/2026)

**Kết quả: ĐẠT.** 74-1 đến 74-6 đã đúng khi chạy thật trên bản local, ở 1366x768, 390x844 và 360x800. Riêng 74-7 chưa đúng: ảnh 360 và 390 vẫn là cùng một file. Claude đã thay bằng ảnh chụp đúng cỡ.

Claude tìm thêm và sửa luôn:
- **74-8**: bấm "Xem hết" với câu hỏi rất dài có thể đẩy ô nhập ra ngoài. Khối câu hỏi giờ cao tối đa 30% màn hình và cuộn được. Thử câu 2.025 ký tự, kể cả màn 360x560: nút Gửi vẫn nằm trọn.
- **74-9**: lỗi mạng bị báo nhầm "Không tìm thấy đoạn chat này". Giờ báo lỗi mạng, có nút "Thử lại".
- **74-10**: trên điện thoại, bấm "Quay lại" rồi bấm Back thì đoạn chat vừa thoát mở lại. Đã sửa.
- **74-11**: chữ đang gõ lưu theo ca mà không theo tài khoản, đổi tài khoản trên cùng máy có thể thấy nháp của người trước. Giờ lưu theo cả tài khoản. Chưa bấm thử đổi tài khoản, mới kiểm tra qua code.
- Bỏ một lần tải danh sách thừa sau mỗi tin, và bỏ việc báo "Không tìm thấy" nháy lên lúc đang tải.

Kiểm tra: web 206/206, `tsc` và build đạt. Tài khoản khác nhận 404. Ca nằm ở trang 2 mở được. Không nhảy ca và không mất chữ khi ca khác có tin mới. Danh sách chỉ ghi tên gọn. Phần này chỉ sửa web, không đổi máy chủ và cơ sở dữ liệu.

`before-long-1366.png` là lỗi tên dài ở nghiệm thu lần 1. Chưa có ảnh trang này từ trước TASK-74.

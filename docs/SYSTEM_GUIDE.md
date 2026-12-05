# FoxyExam: hệ thống hoạt động thế nào (tài liệu kỹ thuật nội bộ)

> **Phạm vi:** toàn bộ hệ thống FoxyExam v2 tính đến 26/11/2026: máy chủ core (Laravel), app thi FoxyClient (Tauri), tầng realtime (Go), ghi hình (LiveKit), dịch vụ AI và camera điện thoại.
>
> **Nội bộ:** tài liệu có ngưỡng phát hiện, giới hạn đã biết và cách tắt từng lớp bảo vệ. **Không đưa tài liệu này vào chatbot công khai.** Chatbot trên landing page dùng [`server/resources/chat/faq_public.md`](../server/resources/chat/faq_public.md).
>
> **Cách đọc:** mỗi mục tự đứng được (để cắt thành đoạn cho RAG). Đường dẫn file tính từ gốc repo. Số liệu lấy từ code, không phải ước lượng.

---

## 1. Tổng quan

FoxyExam là hệ thống thi trực tuyến có giám sát cho trường đại học và trung tâm. Thí sinh **không thi trên trình duyệt**: họ cài **FoxyClient** (app desktop) để máy thi bị khoá và giám sát ở tầng hệ điều hành. Giảng viên và quản trị viên dùng **trang quản trị web**.

### 1.1 Các thành phần

| Thành phần | Thư mục | Công nghệ | Vai trò |
|---|---|---|---|
| Core | `server/` | Laravel 13, Inertia + React, PostgreSQL | Tài khoản, tổ chức, kỳ thi, ngân hàng đề, chấm điểm, vi phạm, trang quản trị, API cho app thi |
| FoxyClient | `client/` | Tauri v2 (Rust) + React | App thí sinh: phòng chờ (precheck), làm bài, giám sát máy, camera, màn hình, AI trên máy |
| Realtime | `realtime/` | Go, Redis | `ingest` nhận dữ liệu từ app thi; `hub` đẩy trạng thái trực tiếp cho giám thị; `worker` chuyển dữ liệu vào core; `record` quản lý ghi hình, ảnh minh chứng, clip, mã hoá |
| Gateway | `gateway/` | nginx | Cổng vào duy nhất: định tuyến, giới hạn tốc độ |
| Ghi hình | trong `docker.compose.server.yml` | LiveKit + Egress, SeaweedFS (S3) | Truyền camera/màn hình cho giám thị và ghi lại |
| AI | `ai/` | Python: insightface, torchvision, LiveKit SDK | Nhận diện khuôn mặt, vật cấm, agent phân tích video trực tiếp |
| App cũ | `foxy-exam-client/` | | Bản cũ, không phát triển nữa |

### 1.2 Sơ đồ luồng dữ liệu

```
FoxyClient ──REST──────────────▶ gateway ─▶ core (Laravel)  ◀── trang quản trị (giảng viên, admin)
    │  ──batch 1 s──────────────▶ gateway ─▶ ingest ─▶ Redis stream ─▶ worker ─▶ core (/api/internal/v1/events/bulk)
    │                                          └─▶ Redis pub/sub ─▶ hub ─WebSocket─▶ màn giám sát
    │  ──camera / màn hình (WebRTC)──▶ LiveKit ─▶ Egress ─▶ S3 (record quản lý)
    │  ──ảnh / clip minh chứng──────▶ gateway ─▶ record ─▶ S3
Điện thoại ──camera phụ (WebRTC)──▶ LiveKit (phòng riêng cam2-…)
AI agent ◀──xem video ẩn── LiveKit ;  agent ──vi phạm (ký HMAC)──▶ core
```

### 1.3 Nguyên tắc thiết kế

- **Máy chủ quyết định.** App thi đo đạc và báo cáo; quyền vào thi, đồng hồ làm bài và việc thu bài do máy chủ quyết định.
- **Chặn trước, ghi nhận sau.** Điều gì chặn được thì chặn ngay ở phòng chờ hoặc trong giờ thi (che bài). Điều gì không chắc chắn thì ghi thành vi phạm để giám thị xem.
- **AI chỉ gợi ý.** Vi phạm do AI phát hiện luôn chờ giám thị duyệt. Vi phạm là sự kiện chắc chắn (dán, mở app cấm) được tự xác nhận.
- **Dữ liệu sinh trắc học tối thiểu.** Tiếng nói được nhận biết ngay trên máy thí sinh; âm thanh chỉ được ghi khi kỳ thi bật "Ghi âm micro cùng video" (`record_audio`) và phòng chờ báo trước. Ảnh khuôn mặt tham chiếu lưu riêng tư. Thí sinh phải đồng ý ở mỗi lần đăng nhập.
- **Mỗi bước ghi vết.** Precheck, vi phạm (có chuỗi băm), thao tác quản trị (audit log).

---

## 2. Vai trò và tổ chức (multi-tenant)

### 2.1 Vai trò

| Vai trò | Ở đâu | Làm gì |
|---|---|---|
| `SUPER_ADMIN` | Tổ chức gốc `ROOT` | Quản trị nền tảng: các trường, gói cước, lead, thông báo hàng loạt, website, tình trạng hệ thống. Có thể "đứng trong" một trường để hỗ trợ |
| `ORG_ADMIN` | Một trường | Quản trị trường: tài khoản, nhập sinh viên từ Excel, cài đặt, chính sách giám sát mặc định, AI soạn đề, báo cáo |
| `TEACHER` | Một trường | Khoá học, ngân hàng đề, kỳ thi, giám sát, chấm bài. Cổng `/lecturer` |
| `STUDENT` | Một trường | Chỉ dùng FoxyClient; bị chặn khỏi trang quản trị |

Không có vai trò "giám thị" riêng: giám thị là `TEACHER` hoặc `ORG_ADMIN` được gắn vào kỳ thi (`exam_proctors`).

### 2.2 Cách cách ly dữ liệu giữa các trường

- `TenantContext` (`server/app/Services/TenantContext.php`) giữ tổ chức đang hoạt động và các quyền (`capabilities`): `organizations`, `managePlans`, `billing`, `users`, `academic`, `quota`, `orgSettings`, `switchOrganization`.
- `EnforceContextScope` ánh xạ đoạn đầu URL dưới `/admin` sang quyền. Ví dụ `exams` cần `academic`, `settings` cần `orgSettings`.
- Trait `BelongsToOrganization` tự lọc `organization_id` trên Course, Exam, User cho mọi người trừ SUPER_ADMIN.
- `enforceOwnership()` chặn truy cập chéo (IDOR) bằng 403.
- `organization_id` gửi lên từ form luôn bị bỏ qua; máy chủ dùng tổ chức đang hoạt động.

### 2.3 Gói cước

Bảng `plans`: giá, kỳ hạn (`period_months`), số **lượt thi** mỗi chu kỳ, giá vượt gói, phí triển khai, số thí sinh mỗi kỳ thi, dung lượng, có AI giám sát hay không, có phát lại code hay không. Danh mục gói của thuyết minh dự án nằm ở `App\Support\PlanCatalog` và [PRICING.md](PRICING.md). Trường không có gói đang hoạt động dùng gói FREE (Thí điểm, 200 lượt). Phí tính theo lượt thi (một thí sinh làm một bài thi), không theo số kỳ thi. Xem mục 16.

### 2.4 Nội dung website (CMS)

Chỉ `SUPER_ADMIN` ở ngữ cảnh `ROOT` chỉnh được (đường dẫn `/admin/site*` cần `managePlans`, mỗi controller kiểm tra lại bằng trait `PlatformOnly`; ORG_ADMIN nhận 403). Trang `/admin/site` có 4 tab, mỗi tab lưu riêng bằng SaveBar:

| Tab | Lưu ở đâu | Hiện ở đâu |
|---|---|---|
| Thông tin chung | `site_settings` (thương hiệu, phần đầu trang chủ, 4 con số, ảnh/video) | Mọi trang công khai |
| Liên hệ & chân trang | `site_settings` (`contact.*`, `footer.*`, `legal.terms.*`) | Chân trang, form tư vấn, trợ lý AI |
| Đội ngũ | bảng `team_members` | `/about`, mỗi `group` là một mục; nhóm có chữ "Cố vấn" dùng thẻ gọn |
| Bài viết | bảng `posts` | `/news`, `/news/{slug}`, khối "Cập nhật mới nhất" trên trang chủ, FoxyClient |

- `SiteSettings` là kho khoá → chuỗi, chỉ nhận khoá có trong `schema()`. Ô để trống = dùng chữ mặc định của frontend (`translations.ts`). Liên kết chân trang là một khoá `footer.links` (JSON `[{label_vi,label_en,url}]`, tối đa 12, url phải bắt đầu bằng `/` hoặc `http(s)://`); lưu `[]` để ẩn cột liên kết.
- Bài viết: `type` là `news`, `release` hoặc `announcement`; `published_at` trống = nháp, ở tương lai = hẹn giờ. Chỉ bài đã tới giờ đăng mới công khai (trang, API, sitemap, trợ lý AI). `slug` duy nhất, để trống thì sinh từ tiêu đề tiếng Việt. Bài `release` bắt buộc có `version` (bỏ chữ `v` ở đầu). Nội dung là Markdown hai thứ tiếng; tiếng Anh trống thì dùng tiếng Việt. Tạo, sửa, đăng, gỡ, xoá đều ghi `audit_logs` (`site.post.*`, `site.team.*`).
- API công khai (60 lần/phút, không cần đăng nhập), dùng cho mục "Có gì mới" của FoxyClient:
  - `GET /api/v1/public/posts?type=release&limit=5&locale=vi|en` → `{data: [{title, slug, type, excerpt, version, cover_image, pinned, published_at, url}]}`, mới nhất trước, `limit` tối đa 50.
  - `GET /api/v1/public/posts/{slug}` → `{data: {..., body}}` (Markdown).
  - `GET /api/v1/public/whats-new?version=0.1.2` → `{data, matched}`: bài phát hành đúng phiên bản (`matched: true`), nếu không có thì bài phát hành mới nhất (`matched: false`), chưa có bài nào thì `data: null`.
- `GET /api/v1/public/facts` có thêm `news` (3 bài mới nhất); trợ lý AI trang chủ có hàm `get_news` đọc cùng nguồn.
- Đội ngũ ban đầu (5 sinh viên, 2 giảng viên cố vấn) được chèn ngay trong migration tạo bảng `team_members`, nên trang `/about` giữ nguyên sau khi triển khai.

---

## 3. Vòng đời một kỳ thi

### 3.1 Chuẩn bị

1. **Khoá học:** giảng viên tạo khoá học và ghi danh sinh viên (tay hoặc nhập Excel).
2. **Bộ đề:**
   - Trắc nghiệm & tự luận: một lựa chọn, nhiều lựa chọn, đúng/sai, điền khuyết, trả lời ngắn, tự luận, câu hỏi nhóm.
   - Lập trình: bài toán có test mẫu và test ẩn.
   - Có thể tạo câu hỏi bằng AI từ Word/PDF (Gemini hoặc DeepSeek, khoá API của trường).
3. **Bốc đề ngẫu nhiên:** `limit_questions` và tỉ lệ theo độ khó (`ratio_per_difficulty`).
   - Hàm `QuestionSettings::draw` bốc theo seed = id lượt thi, nên tải lại trang vẫn ra đúng đề cũ.
   - Câu hỏi nhóm được bốc nguyên nhóm.
4. **Kỳ thi:** chọn khoá học, bộ đề, thời lượng (15–300 phút), giờ mở/đóng phòng, số lượt, danh sách loại trừ, giám thị và **cấu hình giám sát** (mục 6).

### 3.2 Thí sinh vào thi

```
Đăng nhập FoxyClient ─▶ đồng ý xử lý sinh trắc học ─▶ chọn kỳ thi ─▶ PHÒNG CHỜ (precheck)
   ─▶ máy chủ xét lại, cấp mã precheck ─▶ POST /start (cần mã) ─▶ nhận khoá phiên ─▶ làm bài
   ─▶ nộp bài, hoặc máy chủ tự thu (hết giờ / vắng thi), hoặc giám thị kết thúc
```

- Đồng hồ chỉ chạy từ lúc bấm **Bắt đầu**; thời gian ở phòng chờ không tính.
- "Đóng phòng" (`end_time`) chỉ chặn lượt **mới**. Người đang làm vẫn được đủ thời lượng.
- Hạn nộp của mỗi lượt = `started_at + duration_minutes` (`ExamAttempt::deadline()`).

### 3.3 Trạng thái lượt thi

| Trạng thái | Nghĩa |
|---|---|
| `IN_PROGRESS` | Đang làm |
| `SUBMITTED` | Đã nộp; `ended_reason`: trống = thí sinh nộp, `TIME_UP` = hết giờ tự thu, `ABSENT` = mất kết nối quá lâu |
| `FORCE_ENDED` | Giám thị kết thúc, kết thúc cả kỳ thi, hoặc lượt bị huỷ |

### 3.4 Tự thu bài (lệnh `attempts:sweep`)

- Chạy mỗi phút qua Laravel Scheduler (`server/routes/console.php`). Container chạy `php artisan schedule:work` (`server/docker/start.sh`, bật bằng `RUN_SCHEDULER`, chỉ ở **một** bản).
- **TIME_UP:** quá hạn hơn 60 giây.
- **ABSENT:** không có tín hiệu quá `offline_minutes` phút (mặc định 5, đặt 0 để tắt). Tín hiệu là mốc mới nhất trong `last_seen_at`, `updated_at`, `started_at`.
- `AttemptFinisher` khoá dòng dữ liệu nên một lượt không bao giờ bị đóng hai lần (lệnh quét và nút nộp chạy cùng lúc vẫn an toàn).
- Máy chủ là đồng hồ chuẩn: lưu đáp án sau hạn + 60 giây bị từ chối (409 `TIME_UP`) và bài được thu ngay.

### 3.5 Chấm điểm

- **Tự chấm:**
  - Một lựa chọn, nhiều lựa chọn (đúng hết mới có điểm), đúng/sai: được cả hoặc không.
  - Điền khuyết: điểm theo tỉ lệ ô đúng (không phân biệt hoa thường).
  - Trả lời ngắn: so với đáp án mẫu (các đáp án được chấp nhận ngăn bằng `|`).
- **Chấm tay:** tự luận; trả lời ngắn không có đáp án mẫu. Chỉ chấm được sau khi lượt đã kết thúc.
- **Xem lại:** `is_allow_review` cho phép thí sinh xem bài; `is_hide_score` ẩn điểm. Đáp án **không bao giờ** gửi về app trong lúc thi.

---

## 4. Precheck có chữ ký (kiểm tra thiết bị trước khi vào thi)

Đây là cửa chính chặn máy không đạt chuẩn. Code: `client/src/components/ExamLobby.tsx`, `client/src-tauri/src/env_check.rs`, `server/app/Support/Precheck.php`.

### 4.1 Các mục kiểm tra ở phòng chờ

Phòng chờ là các bước có thứ tự (cột bên trái), bước sau chỉ mở khi các bước bắt buộc trước đã đạt; bước đạt thì tự chuyển sang bước kế tiếp, bước không bắt buộc có nút "Bỏ qua":

1. **Đăng ký khuôn mặt**: chỉ hiện (và đứng đầu) khi kỳ thi bật xác thực danh tính mà thí sinh chưa có ảnh tham chiếu; mã QR tự hiện.
2. **Kiểm tra máy**: kết nối, kỳ thi, màn hình, môi trường máy, ứng dụng cấm (tự chạy).
3. **Chọn camera**: camera tự mở khi vào bước; chọn camera khác, nhận diện khuôn mặt.
4. **Xác minh người thật**: màn hình nháy 4 màu (xanh lá, đỏ, tím, vàng, thứ tự ngẫu nhiên) và đo độ đổi màu trên vùng mặt, sau đó chớp mắt và quay đầu.
5. **Micro**, 6. **Chia sẻ màn hình**, 7. **Camera điện thoại**: theo cấu hình kỳ thi.

| Mục | Chặn khi |
|---|---|
| Kết nối máy chủ | Không gọi được máy chủ. Lệch đồng hồ > 2 phút chỉ cảnh báo |
| Kỳ thi | Chưa mở, đã đóng, không được dự thi, hoặc dịch vụ AI kỳ thi cần đang tắt |
| Màn hình | Có capture card / video-in; hơn 1 màn hình (kể cả nhân bản, màn hình ảo) chỉ khi kỳ thi tắt "Cho phép nhiều màn hình" |
| Môi trường máy | Máy ảo (khi kỳ thi chặn), đang bị điều khiển từ xa, hệ điều hành không được phép |
| Ứng dụng cấm | Đang chạy app trong danh sách cấm mặc định |
| Camera | Không mở được; webview không có WebRTC; camera **đang dùng** là camera ảo (khi kỳ thi chặn). Camera ảo khác có trên máy không chặn: danh sách chọn ghi "(camera ảo)", không cho chọn và không bao giờ tự chọn khi có camera thật |
| Khuôn mặt | Không thấy đúng một khuôn mặt nhìn thẳng |
| Người thật (liveness) | Tự chạy khi vào bước "Xác minh người thật" và thấy đúng một khuôn mặt (chạy lại khi đổi camera); trượt thì bấm "Thử lại". Chớp màu: mỗi màu đo 650 ms, đạt khi ≥ 2/4 màu làm kênh màu tương ứng trên mặt tăng ≥ 1,2 mức (0–255) so với lúc chưa nháy; thử 2 lần. Chớp màu không đạt (màn hình tối, đèn mạnh) không tự chặn mà ghi `flash: weak` vào precheck cho giám thị; chớp mắt + quay đầu vẫn bắt buộc. Khi bật xác thực danh tính, nút Bắt đầu khoá tới khi đạt và máy chủ cũng từ chối precheck thiếu `liveness: ok` |
| Khuôn mặt đăng ký | Chưa có ảnh tham chiếu (khi bật xác thực danh tính) |
| Camera phụ | Chưa kết nối điện thoại hoặc sai góc đặt (khi bắt buộc) |
| Micro, chia sẻ màn hình | Khi kỳ thi bắt buộc |

### 4.2 Máy chủ ký precheck

1. Bấm **Bắt đầu** → app gửi `POST /api/v1/student/exams/{id}/precheck`, gồm:
   - mức của từng mục;
   - môi trường: hệ điều hành, máy ảo, điều khiển từ xa, thời điểm khởi động máy, camera đang dùng, các camera ảo thấy được, capture card, số màn hình.
2. Máy chủ xét lại theo chính sách kỳ thi. Mọi lần kiểm tra (kể cả bị từ chối) được lưu ở bảng `exam_prechecks`.
3. Đạt: máy chủ cấp **mã precheck** dùng một lần, hết hạn sau 15 phút, gắn với thí sinh + kỳ thi + máy (mã thiết bị đã băm).
4. `POST /start` (lượt mới **và** vào lại) bắt buộc có mã này, thiếu thì trả `428 PRECHECK_REQUIRED`. Mã của máy A không dùng được trên máy B.

### 4.3 Khoá phiên: tắt máy bật lại phải precheck lại

- Mỗi lần `start`, máy chủ cấp một **khoá phiên** mới (chỉ lưu bản băm) và huỷ khoá cũ.
- App gửi khoá qua header `X-Foxy-Session` và chỉ giữ trong `sessionStorage`, nên khoá mất khi tắt app hoặc khởi động lại máy.
- Tải đề, lưu đáp án, nộp bài và xin phiên realtime đều kiểm tra khoá; khoá sai trả `428`.
- **Hệ quả:**
  - Máy khởi động lại, mở lại app, cửa sổ thứ hai hay máy thứ hai đều phải qua precheck mới làm tiếp.
  - Cửa sổ cũ bị che bài ngay. Câu trả lời chưa gửi vẫn giữ trong hàng đợi.
- Vào lại với thời điểm khởi động khác trước (lệch > 2 phút) → vi phạm `DEVICE_RESTARTED`. Vào lại hoặc gửi yêu cầu từ IP khác → `IP_CHANGED` (ghi một lần cho mỗi địa chỉ mới).
- Mất mạng ≥ 15 giây rồi có lại: app cũng bắt precheck lại.
- Đường đăng nhập bằng mã phòng thi cũ (`/student/login`) bị đóng khi bật precheck (`426`).

Cấu hình (`server/config/foxy.php`):
- `PRECHECK_REQUIRED` (mặc định bật).
- `PRECHECK_ALLOW_DEV`: chấp nhận các mục bị bỏ qua bằng nút DEV. Mặc định chỉ bật khi `APP_ENV=local`; production phải tắt.
- `PRECHECK_TTL_MINUTES` (mặc định 15).

---

## 5. Cách ngăn chặn từng hành vi gian lận

Ở bảng dưới, "chặn" nghĩa là không cho làm hoặc che bài; "ghi" nghĩa là tạo vi phạm cho giám thị.

### 5.1 Máy và môi trường

| Hành vi | Cách xử lý | Chặn / ghi | Code |
|---|---|---|---|
| Thi trong máy ảo | Rust kiểm tra vendor hypervisor (CPUID), chuỗi firmware (SMBIOS/DMI), driver guest (VBox, VMware, QEMU, Xen, Parallels). Chỉ thấy bit "có hypervisor" thì không tính, vì Windows bật VBS/WSL2 cũng báo như vậy | Chặn ở precheck (`block_vm`, mặc định bật) | `env_check.rs`, `Precheck.php` |
| Điều khiển từ xa (RDP, xrdp, SSH -X) | Windows dùng `GetSystemMetrics(SM_REMOTESESSION)`; Linux dùng biến `XRDP_SESSION`/`SSH_CONNECTION`. App điều khiển (AnyDesk, TeamViewer, UltraViewer, RustDesk, Parsec) nằm trong danh sách cấm | Luôn chặn ở precheck; trong giờ thi kiểm tra mỗi 60 s, ghi `REMOTE_SESSION` (CRITICAL, che bài) | `env_check.rs`, `examGuard.ts` |
| Hệ điều hành không được phép | Kỳ thi chọn `allowed_os` | Chặn ở precheck | `Precheck.php` |
| Màn hình thứ hai, màn hình ảo, nhân bản | Đếm màn hình theo cả màn hình đang hoạt động lẫn driver màn hình ảo (spacedesk, Duet, Parsec, DisplayLink…) | Chặn ở precheck; trong giờ thi che bài, ghi `MULTIPLE_MONITORS` | `monitor/`, `examGuard.ts` |
| Capture card (Elgato, AVerMedia, Cam Link…) | Nhận theo tên thiết bị video-in | Chặn ở precheck; trong giờ ghi `CAPTURE_DEVICE` | `monitor/win/devices.rs`, `linux.rs` |
| Cắm thêm USB, bàn phím, chuột | Windows nhận sự kiện cắm/rút ngay; Linux quét mỗi 2 s | Ghi `DEVICE_CHANGED`; ghi `MULTIPLE_KEYBOARDS` khi có hơn 1 bàn phím ngoài | `monitor/` |
| Đổi sang máy khác giữa giờ | `lock_device`: so mã thiết bị (băm) khi vào lại | Chặn (403 `DEVICE_LOCKED`) | `Student/ExamController.php` |
| Hai người dùng chung một máy | Trùng mã thiết bị trong cùng kỳ thi | Hiện cảnh báo đỏ ở trang phiên thi | `MonitoringController::sharedDevice` |
| Khởi động lại máy, mở lại app | Khoá phiên + precheck (mục 4.3) | Bắt precheck lại; ghi `DEVICE_RESTARTED` | `Precheck.php` |
| Đổi mạng / IP | So IP với lần trước | Ghi `IP_CHANGED` (LOW, không cộng điểm rủi ro) | `Precheck.php` |

### 5.2 Phần mềm và thao tác trên máy

| Hành vi | Cách xử lý | Chặn / ghi |
|---|---|---|
| Chạy app cấm (OBS, Discord, Zoom, Zalo, Telegram, Snipping Tool, ShareX…) | Rust quét tiến trình mỗi 1,5 s; danh sách mặc định cộng `banned_apps` của kỳ thi | Che bài + ghi `BANNED_APP`. Giám thị có thể bấm "tắt tiến trình" từ xa (`KILL_PROCESS`); app không tự tắt |
| Chuyển sang cửa sổ khác | Windows: hook đổi cửa sổ đang focus | Ghi `WINDOW_LOST_FOCUS`, hoặc `APP_NOT_ALLOWED` với kỳ thi lập trình có danh sách app được phép |
| Thu nhỏ, thoát toàn màn hình | Mỗi 1,5 s app tự bật lại toàn màn hình, luôn nằm trên cùng, lấy lại focus | Ghi `WINDOW_LOST_FOCUS` khi bị thu nhỏ |
| Phím tắt hệ thống (Win, Alt+Tab, Alt+Esc, Alt+F4, Ctrl+Esc, Ctrl+Shift+Esc, PrintScreen) | Hook bàn phím cấp thấp (Windows) | Chặn phím; ghi `SYSTEM_SHORTCUT` (LOW nếu đã chặn) |
| Đóng cửa sổ thi (X, Alt+F4) | Rust chặn lệnh đóng, hiện hộp xác nhận, nút thoát mở sau 5 s | Không thoát nhầm được |
| Chụp màn hình / quay màn hình | Cửa sổ thi bật `contentProtected`: ảnh chụp và bản quay ra màu đen. PrintScreen bị chặn; app quay màn hình nằm trong danh sách cấm | Chặn |
| Dán, sao chép, cắt, kéo thả văn bản | Chặn ở tầng tài liệu (trừ khi kỳ thi tắt `prevent_paste`); chuột phải luôn bị chặn | Ghi `BULK_PASTE` (dán > 100 ký tự là CRITICAL) và `COPY_ATTEMPT` |
| Phần mềm gõ hộ, macro, AutoHotkey | Phím có cờ `LLKHF_INJECTED` (Windows) | Ghi `SYNTHETIC_INPUT` (HIGH) |
| Mở công cụ nhà phát triển | Đo chênh lệch kích thước cửa sổ mỗi 3 s | Ghi `DEVTOOLS_OPENED` |
| Gõ bất thường so với cả phòng | Heatmap thao tác (phím + chuột theo phút) đánh dấu ô bất thường | Chỉ gợi ý trên trang báo cáo, không tạo vi phạm |

### 5.3 Camera, khuôn mặt, âm thanh (AI trên máy thí sinh)

MediaPipe FaceLandmarker chạy ngay trên máy thí sinh, 15 khung/s với GPU, 5 khung/s với CPU.

| Hành vi | Điều kiện | Vi phạm |
|---|---|---|
| Rời khỏi camera | Không thấy mặt 5 s | `NO_FACE_DETECTED` (MEDIUM) |
| Có người khác | Hai cách chạy song song, cách nào thấy trước thì báo: MediaPipe trên máy thí sinh đếm khuôn mặt (hơn 1 mặt trong 2 s), và agent AI đếm người bằng YOLO (`person`, cả dáng người) trên camera chính, ≥ 2 người ở 2/3 khung, che mặt hay quay lưng vẫn bị đếm. Agent đếm người ở mọi bài thi bật camera, kể cả khi không bật nhận diện vật cấm | `MULTIPLE_PEOPLE` (HIGH) |
| Khuôn mặt không phải người thật | Mỗi khung MediaPipe: chỉ tính giờ khi có đúng 1 mặt, mắt mở; 90 s không chớp mắt lần nào thì báo. Mặt còn bất động hoàn toàn (đầu lệch < 1,5°, khoảng cách không đổi) thì là HIGH: nghi ảnh. Đeo kính râm, che mắt, vắng mặt thì không tính | `FACE_NOT_LIVE` (MEDIUM / HIGH) |
| Quay đầu đi chỗ khác | Lệch > 25° ngang hoặc > 20° dọc trong 6 s | `LOOKING_AWAY` (LOW) |
| Liếc mắt | Đầu thẳng nhưng mắt lệch (blendshape > 0,45) trong 4 s | `GAZE_AWAY` (LOW) |
| Ngồi quá xa | Mặt chiếm < 14% khung hình trong 8 s | `FACE_TOO_FAR` (LOW) |
| Không nhìn màn hình | Không thấy mặt hoặc đang nhìn đi chỗ khác quá 1,5 s | Bài bị làm mờ, không phải vi phạm |
| Tắt camera giữa giờ | Track camera dừng | Che bài + `CAMERA_LOST` |
| Đổi sang camera khác | `deviceId` khác camera đã kiểm tra ở precheck | `CAMERA_TAMPERED` |
| Dùng camera ảo (OBS Virtual Camera, ManyCam, DroidCam, NVIDIA Broadcast, v4l2loopback…) | Tên **camera đang dùng** khớp danh sách khoảng 30 phần mềm camera ảo. Camera ảo chỉ cài trên máy được lưu ở `exam_prechecks.env.virtual_cameras` cho giám thị, không chặn | Chặn ở phòng chờ và precheck (`block_virtual_camera`); giữa giờ bật lại camera mà ra camera ảo → `VIRTUAL_CAMERA`, vẫn che bài |
| Dừng chia sẻ màn hình | Track màn hình dừng | Che bài + `SCREEN_SHARE_STOPPED` |
| Nói chuyện | YAMNet (MediaPipe Audio) trên máy: điểm "giọng nói" ≥ 0,5 ở 3/5 cửa sổ ~1 s. Việc nhận biết chạy trên máy; âm thanh chỉ được ghi khi bật `record_audio` | `SPEECH_DETECTED` (khi bật micro) |
| Người khác thi hộ | Agent AI so khuôn mặt với ảnh đăng ký và mọi góc của bộ đăng ký bằng điện thoại, lấy góc giống nhất: lệch ở 3/5 khung hình (cosine < 0,35; mặc định, chỉnh ở §16.7) | `FACE_MISMATCH` (cần bật xác thực danh tính) |
| Điện thoại, sách, laptop khác trong khung hình | Agent AI phát hiện vật thể: cùng một vật xuất hiện 2/3 khung | `PROHIBITED_DEVICE` (CRITICAL) |
| Để vật cấm trong khung hình (camera chính hoặc camera phụ) | Khi `ai_object_lock` bật (mặc định khi có nhận diện vật cấm): agent báo `POST /api/internal/v1/agent/attempts/{id}/object-lock` khi vật xuất hiện (2/3 khung) và khi vật biến mất (3 khung liền không thấy, hoặc 5 s); core gửi lệnh `AI_LOCK` / `AI_UNLOCK`. App che bài bằng lớp đặc, đồng hồ vẫn chạy, không nhập được; agent gửi lại `AI_LOCK` mỗi 15 s, quá 45 s không nhận thì app tự mở. Giám thị thấy "Đang khoá: phát hiện vật cấm" trên ô thí sinh (`device_info.ai_lock`) | Che bài, không thêm vi phạm (vẫn một `PROHIBITED_DEVICE` mỗi lượt) |

### 5.4 Camera phụ (điện thoại)

| Hành vi | Cách xử lý | Vi phạm |
|---|---|---|
| Không kết nối camera phụ | Chế độ `required` khoá nút Bắt đầu | Không vào được |
| Đặt sai góc | Ở phòng chờ, điện thoại tự gửi ảnh đang phát mỗi 5 s lên `POST /api/v1/public/mobile-camera/{token}/verify`: ảnh không được dọc, không tối/che; AI phải thấy người **và** laptop, tâm hai khung cách nhau ≥ 12% bề ngang (người một bên, laptop một bên). Kết quả hiện ngay trên điện thoại (khung "Bạn"/"Laptop" vẽ lên hình) và máy tính đọc kết quả mới nhất mỗi 4 s qua `GET /student/exams/{id}/mobile-camera` (`layout`). Sau 12 s không có kết quả từ điện thoại thì máy tính tự kiểm tra bằng khung hình nó nhận được | Không vào được |
| Ngắt điện thoại giữa giờ | Mất track LiveKit | `PHONE_DISCONNECTED` (HIGH, che bài) |
| Tắt màn hình, chuyển app trên điện thoại | Trang mất hiển thị | `PHONE_SCREEN_OFF` (HIGH) |
| Đổi sang camera trước | Chặn đổi camera khi đang thi | `CAMERA_TAMPERED` |
| Xoay dọc, đặt nằm phẳng | Cảm biến hướng (beta/gamma) | `PHONE_ORIENTATION_INVALID` |
| Cầm lên, di chuyển điện thoại | Gia tốc kế: độ rung > 0,6 m/s² trong 1,5 s | `PHONE_MOVED`, che bài tới khi kiểm tra lại góc đặt |
| Có người khác ở góc phụ | Agent AI đếm người trên camera điện thoại (mọi bài thi có camera phụ, không cần bật vật cấm ở camera phụ) | `MULTIPLE_PEOPLE` |
| Camera phụ bị xoay lệch dần | Agent AI không còn thấy cả người lẫn laptop ở 4/5 khung | `PHONE_ORIENTATION_INVALID` |
| Không chịu nhìn camera phụ khi được yêu cầu | Kiểm tra ngẫu nhiên: lần đầu sau 6–14 phút, sau đó mỗi 8–18 phút; nhìn camera phụ 10 s, dưới 40% khung đạt là trượt | `SPOT_CHECK_FAILED` |

Điện thoại có nút **Chống chói** (phủ đen, camera vẫn chạy) và Wake Lock để màn hình không tự tắt.

Hình xem trước trên điện thoại là luồng camera gốc nên luôn đúng chiều với người cầm máy (kể cả khi khoá xoay dọc mà đặt máy nằm ngang). Hình gửi đi được xoay thẳng theo trọng lực (`upright-camera.ts`); lưới và khung gợi ý được vẽ theo hình gửi đi rồi xoay ngược lại cho khớp hình xem trước.

### 5.5 Mạng và thời gian

| Hành vi | Cách xử lý |
|---|---|
| Rút mạng để "dừng" đồng hồ | Đồng hồ ở máy chủ; hết giờ vẫn bị thu |
| Mất mạng ngắn | Câu trả lời giữ trong hàng đợi (localStorage), gửi lại khi có mạng; sự kiện giám sát có số thứ tự, gửi lại không bị trùng |
| Mất mạng ≥ 15 s | Có mạng lại phải precheck lại |
| Mất mạng quá ngưỡng | Máy chủ thu bài, ghi "Vắng thi" |

---

## 6. Ràng buộc giữa các tính năng giám sát

Cấu hình nằm ở `exams.monitoring_config`. Mặc định của trường nằm ở `organizations.settings.monitoring_defaults`: chỉ áp dụng cho kỳ thi **mới**, kỳ thi đã tạo giữ bản riêng.

### 6.1 Quy tắc phụ thuộc (`MonitoringConfig::normalize`)

| Tuỳ chọn chính | Tuỳ chọn phụ (tự tắt khi chính tắt) |
|---|---|
| `ai_face_check` (camera + MediaPipe) | `ai_identity` (xác thực danh tính, cần dịch vụ khuôn mặt), `ai_objects` (vật cấm, cần dịch vụ vật thể) |
| `extra_camera` = `optional`/`required` | `extra_camera_objects` (vật cấm qua điện thoại), `extra_camera_spot_check` (kiểm tra ngẫu nhiên) |
| `ai_objects` hoặc `extra_camera_objects` | `prohibited_labels` (chọn trong: cell phone, laptop, book, remote, tv, keyboard, mouse, backpack, handbag, scissors), `ai_object_lock` (khoá bài khi thấy vật cấm; thiếu khoá = bật) |
| `ai_face_check` hoặc `require_screen` | `violation_clips` (quay clip quanh vi phạm) |

Form trên trang quản trị khoá và tắt tuỳ chọn phụ theo đúng quy tắc này. Máy chủ chuẩn hoá lại khi lưu, nên dữ liệu luôn nhất quán.

### 6.2 Tính năng AI phụ thuộc dịch vụ

- Chỉ **bật** được một tính năng AI khi dịch vụ của nó trả lời ping (`GET /health`). Tính năng đã bật từ trước vẫn giữ khi dịch vụ chập chờn (`assertServicesReachable`).
- Kỳ thi cần dịch vụ nào mà dịch vụ đó (hoặc agent) đang tắt thì thí sinh không vào được (503 `AI_SERVICE_UNAVAILABLE`). `AI_ENFORCE=false` bỏ chặn này.
- Kết quả ping được nhớ 10 s nếu tốt, 5 s nếu lỗi.

### 6.3 Bảng tuỳ chọn đầy đủ

| Khoá | Mặc định | Ý nghĩa |
|---|---|---|
| `ai_face_check` | bật | Camera + phân tích khuôn mặt trên máy |
| `ai_identity` | tắt | So khuôn mặt với ảnh đăng ký (cần ảnh, cần dịch vụ) |
| `ai_objects` | tắt | Phát hiện vật cấm trên camera chính |
| `extra_camera` | `off` | Camera phụ điện thoại: tắt / tuỳ chọn / bắt buộc |
| `extra_camera_objects`, `extra_camera_spot_check` | tắt | Vật cấm qua điện thoại, kiểm tra ngẫu nhiên |
| `ai_object_lock` | bật (khi có nhận diện vật cấm) | Che bài trong lúc AI còn thấy vật cấm, tự mở khi vật được cất |
| `require_mic` | tắt | Bắt buộc micro, bật phát hiện tiếng nói |
| `require_screen` | tắt | Bắt buộc chia sẻ màn hình |
| `prevent_paste` | bật | Chặn sao chép/dán |
| `lock_device` | bật | Không cho tiếp tục bài trên máy khác |
| `block_vm` | bật | Chặn máy ảo |
| `block_virtual_camera` | bật | Chặn camera ảo |
| `allowed_os` | `[]` (mọi HĐH) | Hệ điều hành được phép |
| `offline_minutes` | 5 | Phút mất kết nối trước khi thu bài (0 = không tự thu) |
| `banned_apps` | danh sách mặc định | Thêm app cấm riêng của kỳ thi |
| `allowed_apps` | `devenv`, `code` (chỉ kỳ thi lập trình) | App được mở; **có danh sách này thì chế độ khoá toàn màn hình tắt** |
| `violation_clips` | tắt | Quay clip 10–15 s quanh vi phạm |
| `seal_after_exam` | tắt | Mã hoá video và minh chứng sau khi thi |
| `is_shuffle_questions`, `is_shuffle_answers` | bật | Xáo câu và phương án |
| `is_allow_review`, `is_hide_score` | bật, tắt | Cho xem lại bài, ẩn điểm |

---

## 7. Vi phạm: từ lúc phát hiện tới lúc giám thị xử lý

### 7.1 Đường đi

1. App phát hiện, chống trùng theo `cooldown` của từng loại, rồi chụp ảnh minh chứng.
2. App gửi qua realtime (mỗi lô ~1 s, có số thứ tự `seq`). Nếu máy chủ tắt realtime thì gửi qua REST.
3. `ingest` kiểm tra rồi đẩy vào Redis stream. `worker` gom lô và gửi vào core (ký HMAC).
4. Core lưu idempotent theo `client_event_id`, cộng điểm rủi ro và nối chuỗi băm.
5. `hub` đẩy thay đổi lên màn giám sát trong khoảng 1 giây.

Agent AI gửi vi phạm thẳng vào core, cũng ký HMAC. Riêng vật cấm, ngoài vi phạm agent còn báo trạng thái "đang thấy / hết thấy" (`object-lock`) để core khoá và mở bài qua lệnh `AI_LOCK` / `AI_UNLOCK`; việc khoá không tạo thêm vi phạm, app chỉ ghi log.

### 7.2 Danh mục, duyệt và điểm rủi ro

- **Nguồn quy tắc:** `server/app/Support/ViolationCatalog.php` là nguồn duy nhất cho mức độ, cooldown, ngưỡng thời gian và việc có che bài hay không. App đọc qua `GET /api/v1/public/violation-rules`. Danh sách loại hợp lệ còn được lặp lại ở `realtime/internal/events/events.go` và `EventsController`; **thêm loại mới phải sửa cả ba**.
- **Cần duyệt:** 9 loại do AI phát hiện (khuôn mặt, ánh mắt, vật cấm, tiếng nói, kiểm tra ngẫu nhiên) chờ giám thị. Các loại còn lại là sự kiện chắc chắn, được tự xác nhận. Loại lạ mặc định chờ duyệt.
- **Điểm rủi ro:** LOW 5, MEDIUM 15, HIGH 30, CRITICAL 60. Đạt **40** thì lượt thi bị gắn cờ.
- **Giám thị xử lý:**
  - Xác nhận, đánh dấu báo nhầm, hoặc xử lý hàng loạt (tối đa 2000 vi phạm).
  - Thêm vi phạm thủ công (`MANUAL`), kèm ảnh.
  - Huỷ lượt thi: vi phạm vẫn lưu nhưng không tính.
  - Lập **biên bản vi phạm**: không vi phạm / cảnh cáo (trừ % điểm, mặc định 25%) / đình chỉ (0 điểm). Biên bản có link công khai hết hạn, thông báo cho sinh viên, gỡ lại được.

### 7.3 Minh chứng

- **Ảnh:** mỗi vi phạm cần ảnh có tối đa 3 ảnh: màn hình, camera chính, camera điện thoại. JPEG ≤ 1280 px; tối thiểu 8 s giữa hai bộ ảnh cùng loại. App có bộ đệm khung hình 3 s để vẫn có ảnh khi cửa sổ đang ẩn.
- **Clip:**
  - Quay sẵn liên tục trên máy; khi có vi phạm thì cắt khoảng ≥ 4 s trước + 5 s sau.
  - Khi agent AI phát hiện, máy chủ ra lệnh `CLIP` cho app.
  - Giám thị còn cắt được clip tới 120 s từ bản ghi đầy đủ (ffmpeg trên dịch vụ record).
- **Ghi hình:** Track Egress chép nguyên luồng VP8 thành `.webm` cho camera, màn hình và camera điện thoại. Trình phát đồng bộ cả ba nguồn trên một đồng hồ chung.
  - Mất kết nối rồi vào lại: app phát lại track mới, dịch vụ record so mã track (`track_sid`) và mở bản ghi mới cho track đó. Một phiên có thể gồm nhiều đoạn; thanh tua tô xanh phần có hình, đỏ phần mất kết nối. Khi phát tới khoảng trống, khung hiện "Mất kết nối · có hình lại sau N giây" rồi tự chuyển sang đoạn sau.
  - Clip vi phạm (5 s trước, 5 s sau) quay cả camera chính, màn hình và camera điện thoại (luồng điện thoại nhận qua LiveKit).
- **Mã hoá sau thi:** AES-256-GCM theo khối 64 KB (vẫn tua được), mỗi kỳ thi một khoá, khoá bọc bằng `RECORD_SEAL_KEY`. Bản gốc bị xoá; xem qua link có chữ ký, hết hạn sau 15 phút. **Mất `RECORD_SEAL_KEY` là mất dữ liệu.**
- **Chuỗi băm:** mỗi vi phạm lưu `sha256(hash trước | phiên | loại | mức | thời điểm | id sự kiện)`. `GET /admin/attempts/{id}/verify-chain` cho biết dòng đầu tiên bị sửa hoặc xoá. Phần chi tiết, kết quả duyệt và clip không nằm trong chuỗi, vì chúng được phép thay đổi hợp lệ.

---

## 8. Giám sát trực tiếp

- **Màn giám sát kỳ thi:** lưới thí sinh với trạng thái (online, rời cửa sổ, offline sau 20 s không tín hiệu, tạm dừng, đã kết thúc), số vi phạm, câu đang làm, độ tập trung, CPU/RAM, video camera hoặc màn hình (LiveKit, giám thị ẩn, chỉ xem).
- **Lệnh cho thí sinh:**
  - `WARN`: banner nhắc nhở, kèm tin nhắn chat.
  - `PAUSE` / `RESUME`: che hoặc mở bài.
  - `AI_LOCK` / `AI_UNLOCK`: chỉ core gửi theo báo của agent AI (vật cấm trong khung hình); ô thí sinh hiện "Đang khoá: phát hiện vật cấm".
  - `ID_LOCK`: core gửi khi agent báo `FACE_MISMATCH`. Bài bị che tới khi thí sinh bấm "Xác thực lại" và khuôn mặt khớp người đã đăng ký.
  - Xin danh sách tiến trình, tắt một tiến trình.
  - Chat hai chiều.
  - Kết thúc một lượt hoặc cả kỳ thi.
  - Lệnh nằm trong Redis tới khi app xác nhận, nên mất mạng vẫn không mất lệnh.
- **Trang phiên thi:** dòng thời gian vi phạm, ảnh, clip, trình phát đồng bộ, thông tin thiết bị, lịch sử precheck, cảnh báo dùng chung máy, kiểm tra chuỗi băm, xuất CSV (vi phạm, op-log, chat), in báo cáo.
- **Cảnh báo thông minh:** không phải sự kiện nào cũng làm phiền giám thị. Thẻ cảnh báo (góc phải dưới, mỗi thí sinh một thẻ) chỉ hiện khi vi phạm mức Cao/Nghiêm trọng hoặc khi một thí sinh có từ 3 vi phạm trong 1 phút; thẻ cập nhật số lần thay vì chồng thêm. Kèm âm báo, và thông báo của trình duyệt khi giám thị đang ở tab khác. Mọi sự kiện vẫn có trong "Luồng sự kiện".
- **Ô thí sinh trên lưới:** video trực tiếp (camera hoặc màn hình, đổi bằng nút ở thanh công cụ), trạng thái, số vi phạm (huy hiệu đỏ), khoá AI đang bật, tiến độ từng câu, thao tác/phút, các chỉ số realtime (cửa sổ, toàn màn hình, CPU/RAM). Nút "Nhắc" và "Chat" để ngoài; "Tạm dừng" và "Đình chỉ" trong menu ⋯.
- **Báo cáo kỳ thi:** điểm, trạng thái ("Vắng thi", "Hết giờ, tự thu"), heatmap thao tác, xuất CSV.

---

## 9. Dữ liệu cá nhân và sinh trắc học

- **Đồng ý:** thí sinh đồng ý chính sách xử lý sinh trắc học **ở mỗi lần đăng nhập**. Máy chủ ghi lại token, phiên bản chính sách, IP và thời điểm. Các API sinh trắc học từ chối khi chưa đồng ý (`403 BIOMETRIC_CONSENT_REQUIRED`). Trang chính sách: `/biometric-policy`.
- **Ảnh khuôn mặt tham chiếu:**
  - Lưu riêng tư, không công khai.
  - Thí sinh **chỉ đăng ký bằng điện thoại**. Phòng chờ không chụp từ webcam nữa: khi kỳ thi bật xác thực danh tính mà chưa có ảnh, mục "Khuôn mặt đăng ký" tự hiện mã QR và liên kết sao chép được, rồi hỏi trạng thái mỗi 3 giây tới khi xong hoặc mã hết hạn. `POST /student/face/enroll` trả `403 phone_only` cho sinh viên. Giảng viên vẫn tải ảnh lên thay ở trang quản trị.
  - **Liên kết** `/m/face/{token}`: không cần đăng nhập trên điện thoại. Token ngẫu nhiên 48 ký tự, chỉ lưu bản băm SHA-256 (`face_enroll_tokens`), gắn với một sinh viên, hết hạn sau 15 phút, dùng một lần (đánh dấu khi đăng ký thành công; lần gửi lỗi không làm mất token). Tạo mã mới thì mã cũ chưa dùng bị xoá. Trang hiện tên và email đã che (`ng***@truong.edu.vn`) để sinh viên biết đúng tài khoản. Giới hạn: gửi ảnh 5 lần/phút mỗi token và 20 lần/phút mỗi IP, xem thông tin 30 lần/phút mỗi IP.
  - **Chụp nhiều góc trên điện thoại**: MediaPipe FaceLandmarker chạy ngay trong trình duyệt điện thoại, hướng dẫn 5 bước × 2 ảnh: nhìn thẳng, quay trái, quay phải, ngẩng lên, cúi xuống. Ảnh tự chụp khi đúng một khuôn mặt, tư thế (yaw/pitch từ ma trận biến đổi khuôn mặt) nằm trong khoảng của bước, hai mắt mở, mặt đủ lớn và nằm trọn trong khung, giữ yên 3 lần đo liên tiếp, vùng mặt đủ sáng và đủ nét. Ảnh được cắt quanh mặt (lề 45%), tối đa 640 px, JPEG 0,9 ngay trên điện thoại. Chạm ảnh để chụp lại ảnh đó, hoặc chụp lại từ đầu.
  - **Đồng ý trước khi gửi**: trước khi tải lên, trang hiện chính sách sinh trắc học (`GET /api/v1/public/biometric-policy`) với ô tick bắt buộc. Máy chủ từ chối khi thiếu `agree` (422) hoặc `consent_version` khác `BiometricPolicy::VERSION` (409, trang tải lại chính sách). Đồng ý được ghi vào `biometric_consents` với `source = phone-enroll`, phiên bản, IP, user-agent, không có token đăng nhập.
  - **Máy chủ** nhận 5–12 ảnh trong một request (`frames[]` + `meta` là tư thế từng ảnh). Mỗi ảnh qua `/v1/embed` của dịch vụ khuôn mặt: đúng một mặt, điểm ≥ 0,7. Ảnh không đạt bị loại và trả về số thứ tự để điện thoại chụp lại; cần ít nhất 5 ảnh đạt và ít nhất một ảnh nhìn thẳng. Ảnh nhìn thẳng có |yaw|+|pitch| nhỏ nhất trở thành ảnh tham chiếu `faces/{id}.jpg` (mọi chỗ đọc ảnh cũ vẫn dùng được). Cả bộ lưu ở `faces/{id}/{n}.jpg` và `faces/{id}/set.json` (tư thế, ảnh tham chiếu, embedding đã chuẩn hoá từng ảnh), đĩa `local` riêng tư. Dịch vụ khuôn mặt không phản hồi thì trả 503 và không lưu gì.
  - Đăng ký xong ảnh bị khoá. Đổi ảnh phải gửi yêu cầu để giảng viên duyệt. Giảng viên tải ảnh lên thay hoặc xoá thì bộ nhiều góc bị xoá theo.
  - `/admin/faces` → xem ảnh: ảnh tham chiếu và lưới các góc (viền cam là ảnh tham chiếu), qua `GET /admin/users/{id}/face-images` và `/face-images/{n}`.
- **Âm thanh:** tiếng nói được nhận biết ngay trên máy. Khi kỳ thi bật `record_audio` (mặc định bật cùng "Bật micro"), micro được phát lên LiveKit (`Track.Source.Microphone`) và dịch vụ record ghi riêng thành `recordings/{exam}/{attempt}/audio-*.ogg` (Track Egress, Opus không mã hoá lại). Âm thanh máy đang phát (rãnh âm thanh của chia sẻ màn hình, `Track.Source.ScreenShareAudio`) được ghi riêng thành `sysaudio-*.ogg`; không nhúng vào video. Trang xem lại phát cả hai đồng bộ với video, có nút bật/tắt riêng "Micro" và "Âm thanh máy"; clip vi phạm của camera cũng mang tiếng. Máy không bắt được âm thanh hệ thống thì nhật ký app ghi `system sound not captured`.
- **Dữ liệu hành vi (phân tích bất thường):** mỗi lô keylog (~15 s) gửi kèm số liệu: chú ý trung bình, số mặt lớn nhất, giây không thấy mặt, giây nhìn đi chỗ khác, số lần và số giây rời cửa sổ, nhịp gõ (trung bình và độ lệch khoảng cách giữa hai phím, ms). Khi lượt thi kết thúc, `BehaviourSamples::build` gộp thành một dòng mỗi phút trong `attempt_behaviour_samples` (phím, phím giả lập, dán, nhấp chuột, nhịp gõ, chú ý, mặt, rời cửa sổ, CPU/RAM, số vi phạm theo loại và nhãn của giám thị: `confirmed` / `false_positive` / chưa duyệt). Lệnh `behaviour:collect` chạy mỗi giờ để thêm sự kiện đến muộn và quyết định duyệt mới. `php artisan behaviour:export [--exam=] [--since=] [--labelled]` xuất CSV vào `storage/app/private/exports/`: thí sinh và lượt thi được thay bằng mã HMAC (khoá `APP_KEY`), không có tên, email, mã số, nội dung, ảnh hay âm thanh.
- **Video:** chỉ giám thị của trường xem được; có thể mã hoá sau thi; có thể đặt thời hạn lưu (`RECORD_RETENTION_DAYS`).
- **Mã thiết bị:** chỉ gửi bản băm có salt của machine id.
- **Khoá API AI của trường:** mã hoá trên máy chủ, giao diện chỉ hiện 4 ký tự cuối.

---

## 10. Bảo mật hệ thống

- **Đăng nhập:**
  - Giới hạn 120 lần/phút mỗi IP và 10 lần/phút mỗi tài khoản + IP. `LoginGuard`: 10 lần sai/5 phút mỗi nơi gọi, 100 lần/15 phút mỗi tài khoản, IPv6 gộp theo /64.
  - Mở khoá: `php artisan foxy:unlock-login {login}`.
  - Áp dụng cho API, `/oauth/token` và form `/login` trên web.
- **Gateway:** 30 request/s mỗi token (hoặc IP), 10 request/s mỗi IP cho đăng nhập. Đường `/rt/*/internal` và `/metrics` trả 404 từ bên ngoài.
- **Giữa các dịch vụ:**
  - Ký HMAC-SHA256 (`RT_INTERNAL_SECRET`, lệch giờ tối đa ±5 phút).
  - App thi và giám thị dùng JWT ngắn hạn (`RT_JWT_SECRET`). Token của thí sinh chỉ gửi được dữ liệu cho đúng lượt thi của mình.
- **Proxy tin cậy:** chỉ dải IP nội bộ được đặt `X-Forwarded-For`, nên client không giả IP được.
- **Token lưu dạng băm:** precheck, khoá phiên, link camera điện thoại, link đăng ký khuôn mặt.
- **Cập nhật app:** ký minisign. Khoá bí mật `foxyexam-updater.key` không được commit. Quy trình phát hành: `docs/CLIENT_RELEASE.md`.
- **Phiên bản client tối thiểu:** `FOXY_MIN_CLIENT_VERSION`, client cũ nhận 426 và được đưa sang cửa sổ cập nhật. Giới hạn chống sửa app: `docs/CLIENT_SECURITY.md`.

---

## 11. Triển khai và vận hành

- **Máy chủ:** `docker compose -f docker.compose.server.yml up -d --build`.
  - Dịch vụ: gateway, app, ingest, hub, worker, record, livekit, egress, postgres, redis, s3.
  - Container `app` tự migrate (`RUN_MIGRATIONS`) và chạy scheduler (`RUN_SCHEDULER`, chỉ một bản).
- **CI/CD:** `.github/workflows/server-ci.yml`.
  - Các bước: chạy migrate trên PostgreSQL, kiểm tra TypeScript và build, chạy test bắt buộc, gọi webhook Coolify, kiểm tra `/up`.
- **AI:** chạy riêng bằng `ai/docker-compose.yml` (thêm `docker-compose.gpu.yml` nếu có GPU). Điền địa chỉ ở **Tình trạng hệ thống → Địa chỉ các dịch vụ**, và đặt `AI_TOKEN` giống nhau ở core và dịch vụ AI.
  - Năng lực: 1 nhân CPU theo dõi được khoảng 8–10 thí sinh ở 1 khung/s.
- **App thi:** `pnpm tauri build`.
  - Windows là nền tảng đầy đủ nhất. Linux: xem [`LINUX_TEST.md`](LINUX_TEST.md).
  - Phát hành qua GitHub Releases, app tự cập nhật.
- **Biến môi trường quan trọng:**
  - Precheck: `PRECHECK_REQUIRED`, `PRECHECK_ALLOW_DEV`.
  - AI: `AI_ENFORCE`, `AI_FACE_URL`, `AI_OBJECT_URL`, `AI_AGENT_URL`, `AI_TOKEN`.
  - Realtime và ghi hình: `RT_JWT_SECRET`, `RT_INTERNAL_SECRET`, `RECORD_SEAL_KEY`, `RECORD_RETENTION_DAYS`.
  - Sinh trắc học: `BIOMETRIC_CONSENT_REQUIRED`.
- **Dung lượng đĩa:**
  - Log container được xoay vòng (`json-file`, 10 MB × 3 file mỗi service) trong mọi file compose.
  - Image không mang theo bộ biên dịch hay cache pip/apt.
  - Cache build và image cũ trên máy chủ: bật **Docker cleanup** trong cài đặt server của Coolify (ngưỡng ổ đĩa), hoặc chạy định kỳ `docker builder prune -af --filter until=72h && docker image prune -af --filter until=72h`.
  - Video: `RECORD_RETENTION_DAYS` xoá bản ghi cũ.
- **Kiểm tra sức khoẻ:** `/up` (Laravel), `/admin/platform/health` (DB, cache, storage, realtime, record, từng dịch vụ AI).

---

## 12. Giới hạn đã biết

Các mục này nên đưa vào kế hoạch sửa. Mục đánh dấu ✅ đã sửa ngày 26/11/2026.

**Nền tảng**
- Linux không có hook bàn phím, không chặn phím tắt, không theo dõi cửa sổ đang focus, không phát hiện gõ giả lập (giới hạn của Wayland).
- macOS hầu như chưa có giám sát tầng hệ điều hành: không có danh sách tiến trình, thiết bị hay màn hình.
- WebKitGTK trên nhiều bản Linux thiếu WebRTC, nên camera không gửi được cho giám thị.

**App thi chưa đọc một số tuỳ chọn**
- `offline_minutes`: app cố định 5 phút.
- `max_paste_chars`: app cố định 100 ký tự.
- `prevent_tab_switch` và `track_keystroke_dynamics` chưa được app dùng.
- Kiểm tra "Ứng dụng cấm" ở phòng chờ chỉ dùng danh sách mặc định; danh sách riêng của kỳ thi chỉ áp dụng khi đã vào thi.

**Khoá toàn màn hình**
- Kỳ thi lập trình có `allowed_apps` thì tắt chế độ khoá toàn màn hình và chặn phím tắt.

**Tín hiệu điện thoại**
- Tín hiệu từ điện thoại (bị di chuyển, tắt màn hình…) đi qua máy thí sinh rồi mới tới máy chủ. App bị sửa có thể bỏ qua chúng. Agent AI chỉ xem được video, không nhận được kênh dữ liệu này.

**AI**
- Phòng chờ không đối chiếu khuôn mặt với ảnh đăng ký trên máy chủ; việc đối chiếu chỉ do agent làm trong giờ thi.
- Liveness chỉ chạy trên máy thí sinh.
- Nếu không cấu hình `AI_AGENT_URL`, kỳ thi cần AI vẫn mở được dù không có agent nào phân tích video.
- `AI_TOKEN` để trống thì các endpoint AI mở công khai.
- Ngưỡng khuôn mặt của agent cố định 0,35, không đọc `FACE_MATCH_THRESHOLD`.
- `ai/docker-compose.yml` đặt sai tên biến: `INSIGHTFACE_MODEL` và `FACE_THRESHOLD`, trong khi code đọc `FACE_MODEL` và `FACE_MATCH_THRESHOLD`.
- COCO không có lớp tai nghe; nhãn `monitor` không tồn tại trong COCO.
- Phòng chờ chấp nhận độ tin cậy 0,30 cho bước kiểm tra góc đặt điện thoại, còn agent dùng 0,5.
- ✅ Agent không còn báo "laptop" là vật cấm trên camera điện thoại (điện thoại vốn phải nhìn thấy laptop).

**Gói cước, quyền và bảo mật**
- Chưa kiểm tra: số thí sinh mỗi kỳ thi, quyền "có AI giám sát" khi tạo kỳ thi trên web, dung lượng.
- Giám thị được gắn vào kỳ thi chưa giới hạn quyền xem: mọi giảng viên trong trường đều giám sát được mọi kỳ thi của trường.
- Token Sanctum không hết hạn.
- App thi tắt CSP.
- JWT realtime cũ vẫn hợp lệ tới khi hết hạn, dù khoá phiên đã đổi.

**Đã sửa ngày 26/11/2026**
- ✅ Dịch vụ ingest (Go) thiếu 9 loại vi phạm (`PHONE_SCREEN_OFF`, `PHONE_ORIENTATION_INVALID`, `PHONE_MOVED`, `CAMERA_TAMPERED`, `VIRTUAL_MACHINE`, `VIRTUAL_CAMERA`, `REMOTE_SESSION`, `IP_CHANGED`, `DEVICE_RESTARTED`), nên các loại này gửi qua realtime đều bị bỏ.
- ✅ Gateway giới hạn 2 MB cho `/rt/record/`, nên clip vi phạm lớn bị từ chối. Đã nâng lên 64 MB.
- ✅ Giảng viên bị 403 ở trang biên bản vi phạm (code kiểm tra vai trò `LECTURER` không tồn tại).
- ✅ Form đăng nhập web không giới hạn số lần thử.

---

## 13. FAQ kỹ thuật

### Kiến trúc

**H: Vì sao bắt thí sinh cài app thay vì thi trên web?**
Trình duyệt không chặn được phím tắt hệ thống, không biết app nào đang chạy, không phát hiện máy ảo, capture card hay màn hình thứ hai, và không chống chụp màn hình được. FoxyClient (Tauri + Rust) làm được những việc đó ở tầng hệ điều hành.

**H: Vì sao realtime viết bằng Go mà không để Laravel nhận trực tiếp?**
Mỗi thí sinh gửi một lô mỗi giây. 500 thí sinh là 500 request/s chỉ để báo "còn sống". `ingest` nhận, kiểm tra và ghi Redis trong vài mili giây. `worker` gom thành lô lớn gửi vào Laravel, và heartbeat chỉ ghi vào DB mỗi 15 s cho mỗi lượt.

**H: Nếu Redis hoặc worker chết, có mất vi phạm không?**
Không.
- Redis bật AOF và `noeviction`.
- Sự kiện nằm trong stream tới khi Laravel xác nhận. `worker` tự nhận lại tin bị treo quá 30 s; sau 5 lần lỗi thì chuyển sang hàng `foxy:events:dlq`.
- Phía app giữ hàng đợi có số thứ tự; gửi lại không bị trùng.

**H: Thêm một loại vi phạm mới cần sửa ở đâu?**
1. `server/app/Support/ViolationCatalog.php` (nhãn, mức độ, cooldown, có cần duyệt không).
2. `server/app/Http/Controllers/Api/Internal/EventsController.php` (`VIOLATION_TYPES`).
3. `realtime/internal/events/events.go` (`ViolationTypes`). Thiếu bước này thì ingest âm thầm bỏ vi phạm.
4. `client/src/lib/api.ts` (`ViolationType`), `client/src/lib/evidence.ts` (nguồn ảnh minh chứng nếu cần).
5. `server/resources/js/components/foxy/domain.ts` (nhãn tiếng Việt trên trang quản trị).

**H: Máy chủ biết thí sinh còn online bằng cách nào?**
Mỗi lô gửi lên cập nhật `ls` trong Redis. `hub` báo offline sau 20 s không có tín hiệu. `worker` chuyển `last_seen_at` vào DB, và lệnh `attempts:sweep` dùng mốc đó để thu bài vắng thi.

### Precheck và vào thi

**H: Thí sinh sửa app để báo "mọi thứ OK" thì sao?**
- Máy chủ vẫn tự xét lại chính sách: máy ảo, HĐH, camera ảo, điều khiển từ xa, số màn hình.
- Không có mã precheck thì không vào thi được.
- Các lớp sau vẫn hoạt động: video do giám thị xem trực tiếp và được ghi lại, agent AI phân tích video phía máy chủ, giám thị nhìn thấy điều bất thường.
- Báo cáo từ máy thí sinh không bao giờ được coi là bằng chứng tuyệt đối; đó là lý do có nhiều lớp.

**H: Mã precheck hết hạn bao lâu? Dùng lại được không?**
15 phút, dùng một lần, gắn với máy đã kiểm tra.

**H: Thí sinh đang thi thì máy sập nguồn. Chuyện gì xảy ra?**
1. Máy chủ vẫn giữ lượt thi; đồng hồ vẫn chạy.
2. Mở lại app: app đưa về phòng chờ, phải precheck lại.
3. Vào lại cùng lượt thi, câu trả lời đã lưu vẫn còn. Máy chủ ghi `DEVICE_RESTARTED`.
4. Nếu quá `offline_minutes` mới quay lại thì bài đã bị thu ("Vắng thi").

**H: Thí sinh mở app trên máy thứ hai để tra cứu bằng cửa sổ cũ?**
- Lần vào sau làm khoá phiên của cửa sổ trước mất hiệu lực, nên chỉ một nơi làm bài được.
- `lock_device` không cho tiếp tục trên máy khác.
- Hai thí sinh dùng chung một máy sẽ hiện cảnh báo.

**H: Vì sao chỉ thấy bit "hypervisor" thì không kết luận là máy ảo?**
Windows 11 bật Memory Integrity (VBS), Hyper-V hoặc WSL2 đều chạy chính hệ điều hành chủ trên hypervisor của Microsoft; bit này bật trên rất nhiều máy thật. Chặn theo bit này sẽ chặn nhầm sinh viên. Vì vậy chỉ tính khi có bằng chứng rõ: vendor VM thật, chuỗi firmware của VM, hoặc driver guest.

**H: Máy ảo "giấu mình" có lọt không?**
Có thể. Một VM được cấu hình kỹ có thể giấu CPUID và SMBIOS. Đây là cuộc đua không có điểm kết thúc; các lớp video và AI vẫn phát hiện hành vi bất thường. Có thể thêm kiểm tra độ trễ timing hoặc MAC prefix nếu cần.

**H: Vì sao đổi IP chỉ ghi mức LOW mà không chặn?**
Đổi Wi-Fi sang 4G, hoặc mạng trường đổi IP NAT, là chuyện bình thường. Ghi lại để giám thị đối chiếu khi có nghi vấn; IP_CHANGED không cộng điểm rủi ro.

### Giám sát

**H: AI có tự đánh trượt thí sinh không?**
Không. Mọi phát hiện của AI (khuôn mặt, ánh mắt, vật cấm, tiếng nói) đều chờ giám thị duyệt. Quyết định xử lý là của con người, qua biên bản vi phạm.

**H: Thí sinh liếc xuống bàn phím có bị ghi vi phạm không?**
- Liếc ngắn thì không: ánh mắt phải lệch liên tục 4 s mới ghi `GAZE_AWAY`, quay đầu phải 6 s mới ghi `LOOKING_AWAY`. Cả hai đều mức LOW và cần duyệt.
- Bài bị làm mờ ngay khi nhìn ra ngoài quá 1,5 s, nhưng làm mờ không phải vi phạm.

**H: Vì sao kỳ thi lập trình lại tắt khoá toàn màn hình?**
Kỳ thi lập trình có thể cho dùng Visual Studio hoặc VS Code (`allowed_apps`). Cửa sổ thi không thể vừa luôn nằm trên cùng vừa cho mở IDE. Thay vào đó, mọi app ngoài danh sách được phép đều bị ghi `APP_NOT_ALLOWED`.

**H: Phát hiện nói chuyện có gửi âm thanh lên máy chủ không?**
Việc phát hiện thì không: YAMNet chạy ngay trên máy thí sinh, chỉ kết quả "có tiếng nói" được gửi đi. Riêng khi kỳ thi bật "Ghi âm micro cùng video" thì âm thanh micro được ghi cùng bản ghi phiên thi (phòng chờ báo trước cho thí sinh).

**H: Clip vi phạm dài bao lâu?**
10–15 s: tối thiểu 4 s trước và 5 s sau thời điểm vi phạm. Hai clip cách nhau ít nhất 15 s. Giám thị có thể tự cắt đoạn tới 120 s từ bản ghi đầy đủ.

**H: Quay clip vi phạm có làm máy thí sinh chậm không?**
Mỗi nguồn dùng hai bộ ghi luân phiên (đoạn 10 s, lệch nhau 5 s) trên bản sao đã thu nhỏ: camera 640×360 ở 10 khung/s, màn hình 1280×720 ở 5 khung/s, VP8, nên tốn ít hơn nhiều so với luồng phát trực tiếp (chưa có số đo chuẩn trên nhiều cấu hình máy). Khi CPU ≥ 85% trong 3 lần đo liên tiếp (mỗi 5 s), các bộ ghi đang chạy tự dừng và không quay clip mới cho tới khi CPU < 65% trong 3 lần đo; clip đang giữ dở vẫn được hoàn tất. Bản ghi đầy đủ phía máy chủ (Track Egress, không tốn CPU của thí sinh) vẫn có đoạn đó.

**H: Giám thị có thấy màn hình thí sinh không?**
Có, nếu kỳ thi bắt buộc chia sẻ màn hình. Màn giám sát hiện camera hoặc màn hình; trang phiên thi phát đồng bộ camera, màn hình và camera điện thoại.

**H: Giám thị có xem được nhiều kỳ thi của trường khác không?**
Không. Mọi truy vấn được lọc theo tổ chức. Chỉ Root Admin (nền tảng) chuyển vào trường để hỗ trợ được.

### Camera phụ

**H: Vì sao điện thoại phải nhìn thấy cả người lẫn laptop?**
Góc chéo khoảng 90° cho thấy tay, bàn phím, mặt bàn và màn hình laptop, là những chỗ camera trước không thấy. Phòng chờ dùng AI xác nhận khung hình có người **và** laptop.

**H: Điện thoại tắt màn hình thì camera có dừng không?**
Trình duyệt di động sẽ dừng camera khi tắt màn hình bằng nút nguồn, và việc này bị ghi `PHONE_SCREEN_OFF`. Muốn giảm chói thì dùng nút **Chống chói** trên trang: màn hình phủ đen nhưng camera vẫn chạy. Wake Lock giữ màn hình không tự tắt.

**H: Làm sao biết điện thoại bị cầm lên?**
Gia tốc kế: điện thoại đặt yên trên bàn gần như không đổi gia tốc. Cầm lên thì rung và lệch. Rung vượt ngưỡng trong 1,5 s thì báo, đứng yên lại 3 s thì hết báo.

**H: Link camera điện thoại có bị người khác dùng không?**
Token dài, lưu dạng băm, gắn với đúng thí sinh và kỳ thi, hết hạn sau 8 giờ hoặc khi nộp bài. Điện thoại chỉ phát vào phòng riêng `cam2-…` và không xem được ai.

### Dữ liệu và vận hành

**H: Câu trả lời có mất khi mất mạng không?**
Không. Câu trả lời được giữ trong localStorage, mỗi câu chỉ giữ bản mới nhất, và gửi lại khi có mạng. Trước khi nộp, app bắt gửi hết; còn câu chưa gửi thì không cho nộp và báo rõ.

**H: Hết giờ mà thí sinh đang mất mạng?**
Máy chủ thu bài với các câu đã lưu tới lúc đó. Câu chưa kịp gửi lên không được tính.

**H: Đề thi có lộ đáp án qua API không?**
Không. API gửi đề cho app đã lọc đáp án (`QuestionSettings::forClient`); test ẩn của bài lập trình không bao giờ gửi đi. Đáp án chỉ xuất hiện khi xem lại sau thi, nếu kỳ thi cho phép.

**H: Hai thí sinh có nhận cùng một đề không?**
Nếu bật bốc ngẫu nhiên thì mỗi lượt có đề riêng (seed = id lượt thi) theo tỉ lệ độ khó; ngoài ra còn xáo câu và xáo phương án.

**H: Video lưu ở đâu, bao lâu?**
Trong S3 nội bộ (SeaweedFS), giữ mãi mãi mặc định. Đặt `RECORD_RETENTION_DAYS` để tự xoá. Bật `seal_after_exam` để mã hoá.

**H: Chạy bao nhiêu thí sinh cùng lúc được?**
- Phần realtime chịu được hàng nghìn lượt nhờ gom lô, và tự giãn chu kỳ gửi khi quá tải.
- Giới hạn thực tế nằm ở băng thông LiveKit/egress (video) và AI (1 nhân CPU khoảng 8–10 thí sinh).
- Kế hoạch demo 10 thí sinh: [`PLAN_DEMO_10.md`](PLAN_DEMO_10.md).

**H: Tắt các lớp bảo vệ để test thế nào?**
- Bản dev của app có nút DEV để bỏ qua từng bước; bản phát hành không bật được.
- Phía máy chủ:
  - `PRECHECK_ALLOW_DEV=true` (chỉ local), `PRECHECK_REQUIRED=false`.
  - `AI_ENFORCE=false`.
  - `BIOMETRIC_CONSENT_REQUIRED=false` (chỉ dùng trong test).

**H: Làm sao kiểm tra nhật ký vi phạm có bị ai sửa trong DB không?**
Gọi `GET /admin/attempts/{id}/verify-chain`, hoặc xem phần kiểm tra chuỗi trên báo cáo phiên thi. Kết quả trả `ok` hoặc id của vi phạm đầu tiên bị sửa hoặc xoá.

**H: Tạo câu hỏi bằng AI có gửi tài liệu đi đâu không?**
Có: tài liệu được gửi tới Gemini hoặc DeepSeek bằng khoá API của trường. Vì vậy không nên dùng tài liệu có thông tin cá nhân của sinh viên. Có chế độ "tự dán vào chatbot" không cần khoá. Câu hỏi AI tạo chỉ là nháp; giảng viên duyệt rồi mới lưu.

---

## 14. Tài liệu liên quan

| File | Nội dung |
|---|---|
| [`CLIENT_EXAM_FLOW.md`](CLIENT_EXAM_FLOW.md) | Luồng app thi chi tiết, precheck, camera phụ |
| [`REALTIME.md`](REALTIME.md) | Giao thức realtime (một số mục cũ hơn code: danh sách lệnh và loại vi phạm, xem mục 7 ở trên) |
| [`VIOLATIONS.md`](VIOLATIONS.md) | Danh mục vi phạm |
| [`I18N.md`](I18N.md) | Ngôn ngữ giao diện, thông báo và thông điệp API (vi/en) |
| [`PROCTORING_TOOLS.md`](PROCTORING_TOOLS.md) | Chat, clip, CSV, sinh trắc học |
| [`ACCOUNTS.md`](ACCOUNTS.md) | Tài khoản seed |
| [`LINUX_TEST.md`](LINUX_TEST.md) | Chạy thử trên Linux, kịch bản kiểm tra |
| [`PLAN_DEMO_10.md`](PLAN_DEMO_10.md) | Kế hoạch demo 10 thí sinh với GPU |
| [`DEPLOY_CHECKLIST.md`](DEPLOY_CHECKLIST.md) | Triển khai |
| [`server/resources/chat/faq_public.md`](../server/resources/chat/faq_public.md) | FAQ công khai cho chatbot landing page |
| `ai/README.md` | Dịch vụ AI |

---

## 15. Trợ lý AI trên landing page

- **Giao diện:** góc phải dưới mọi trang công khai có Zalo (`contact.zalo`, hoặc tự tạo từ hotline), Liên hệ (cuộn tới form `#tu-van`) và Trợ lý AI (`ContactDock.tsx`).
  Bật/tắt ở **Website → Liên hệ → Trợ lý AI**; nút AI chỉ hiện khi máy chủ có `CHAT_DEEPSEEK_KEY`.
- **Kiến thức:** `server/resources/chat/faq_public.md`, gửi nguyên văn ở đầu system prompt (cố định để DeepSeek cache, rẻ và nhanh).
  Bổ sung FAQ ở file này. Câu trợ lý không trả lời được hiện ở trang **Khách tiềm năng** để bổ sung.
- **Dữ liệu động qua function calling** (`App\Services\LandingChat`, nguồn `App\Support\PublicFacts`, cache 60 s):
  `get_plans` (gói, giá, giới hạn), `get_contact`, `get_download` (phiên bản FoxyClient). Không có con số nào đóng băng trong prompt.
  Cùng dữ liệu được mở công khai ở `GET /api/v1/public/facts` cho bot/crawler khác đọc.
- **Đặt dịch vụ:** trợ lý hỏi thông tin còn thiếu rồi gọi `open_contact_form`; khung chat hiện form điền sẵn. **Trợ lý không bao giờ tự gửi**:
  khách kiểm tra, đọc điều khoản (cùng modal với form trang chủ) và bấm gửi → `POST /pilot-requests` với `source=chat`, gói, quy mô, nhu cầu → hộp Leads.
- **Tốc độ và giới hạn:** trả lời streaming (SSE `POST /chat`), `max_tokens` 450, tối đa 3 vòng gọi hàm, gửi 10 lượt hội thoại gần nhất;
  15 câu/phút mỗi IP và `CHAT_DAILY_LIMIT` câu/ngày cho cả site. Lỗi của DeepSeek không hiện cho khách.
- **Rào chắn:** chỉ trả lời theo FAQ + kết quả hàm, từ chối hướng dẫn lách giám sát, không bao giờ nạp tài liệu nội bộ này.

---

## 16. Tín dụng (credit) và AI hệ thống

### 16.1 Hai loại credit

Mỗi đơn vị có hai số dư trong `organization_credits`: **lượt thi** (`exam_credits`, một lượt = một thí sinh làm một bài thi) và **credit AI** (`ai_credits`). Số lượt đã vượt gói trong chu kỳ nằm ở `exam_overage`.
Mọi thay đổi đi qua `App\Services\CreditService`: khoá dòng số dư (`lockForUpdate`), ghi một dòng sổ `credit_transactions` kèm `balance_after`, không bao giờ để số dư âm (thiếu thì ném `InsufficientCredits`, không ghi gì).
Lý do (`reason`) trong sổ: `grant` (cấp lần đầu), `renewal` (cấp lại theo chu kỳ), `topup` (nền tảng nạp thêm), `usage` (sử dụng), `overage` (lượt thi vượt gói, delta 0, để đối soát hoá đơn), `refund` (hoàn lại), `adjust` (điều chỉnh, có thể âm).
Gia hạn và hoàn tiền có `idempotency_key` duy nhất nên không thể ghi hai lần.

| Thao tác | Trừ | Ghi chú |
|---|---|---|
| Thí sinh bắt đầu một lượt thi (`POST /api/v1/student/exams/{id}/start`, lượt mới) | 1 lượt thi | Trừ trong cùng transaction với việc tạo `exam_attempts` (ref `attempt:{id}`). Làm tiếp lượt đang dở không trừ. Hết lượt: gói có `overage_price` (gói học kỳ) vẫn cho thi, tăng `exam_overage` và ghi dòng `overage`; gói khác trả 402 `NO_ATTEMPTS_LEFT` |
| Tạo kỳ thi (`POST /admin/exams`, `POST /api/v1/admin/exams`) | 0 | Chỉ từ chối khi đơn vị không thể bắt đầu thêm lượt nào (`CreditService::canStartAttempt`) |
| Tạo câu hỏi bằng **AI hệ thống** (trong bộ đề, hoặc "Tạo bộ đề từ file") | `credits.ai_cost` credit AI (mặc định 1) cho mỗi lần chạy AI | Trừ **trước** khi gọi nhà cung cấp, **hoàn lại** nếu gọi lỗi, JSON hỏng hoặc không có câu nào dùng được. Lưu bộ đề sau đó không trừ thêm |
| Tạo câu hỏi bằng **khoá API riêng của trường** | 0 | Chi phí tính trên tài khoản nhà cung cấp của trường |

Giá AI (`credits.ai_cost`) nằm trong `system_settings` (`credits.exam_cost` không còn dùng), sửa ở **AI hệ thống** (`/admin/platform/ai`). Đặt 0 để miễn phí.

### 16.2 Hạn mức theo gói và chu kỳ

- `plans.exam_credits_per_cycle` (lượt thi), `plans.ai_credits_per_cycle` (sửa ở trang Gói dịch vụ). Giá trị của từng gói: [PRICING.md](PRICING.md).
- **Chu kỳ** = `plans.period_months` tháng tính từ `starts_at` của gói đang hoạt động (học kỳ: 6, tại chỗ: 12). `period_months = 0` (gói theo lớp, thí điểm): lượt được cấp **một lần**, không cấp lại, `renews_at` rỗng. Đơn vị không có gói: theo FREE từ ngày tạo đơn vị. Khoá chu kỳ `s{subscription_id}:{n}` (gói 1 tháng), `s{id}:p{period}:{n}` (kỳ hạn khác) hoặc `free:{n}`.
- Sang chu kỳ mới `exam_overage` về 0; số lượt vượt của chu kỳ cũ vẫn còn trong sổ (`reason = overage`).
- **Gia hạn = đặt lại (reset), không cộng dồn.** Sang chu kỳ mới số dư bằng đúng hạn mức của gói; phần chưa dùng và phần nạp thêm của chu kỳ trước hết hạn. Lý do: dễ đoán, khớp với giới hạn tháng cũ, không tích luỹ vô hạn. Nạp thêm vì thế nên làm gần đầu chu kỳ, hoặc nâng hạn mức của gói.
- Gói hết hạn → không còn gói hoạt động → chu kỳ tiếp theo theo FREE.
- Lần đầu một đơn vị được "nhìn thấy" (mở trang, tạo kỳ thi…), dòng số dư được tạo và cấp hạn mức (`grant`). Mỗi thao tác trừ credit cũng tự gia hạn nếu đã sang chu kỳ mới, nên không phụ thuộc hoàn toàn vào lịch chạy.
- Đổi gói ở trang Tổ chức (sửa gói của subscription hiện có) chỉ có hiệu lực credit từ chu kỳ sau. Đổi gói / gia hạn ở **Tài khoản & tín dụng** tạo subscription mới từ hôm nay (huỷ cái cũ) nên cấp lại credit ngay.

### 16.3 Lệnh hằng ngày `credits:daily`

Chạy 01:00 mỗi ngày (`routes/console.php`). Chạy bao nhiêu lần trong ngày cũng được, mọi tác động đều có khoá:
- Gia hạn các đơn vị đã sang chu kỳ mới (khoá: chu kỳ).
- Cảnh báo cán bộ của đơn vị (`Notify::staff`) khi số dư **dưới 20%** hạn mức chu kỳ và khi **về 0**. Mỗi mức chỉ báo một lần; số dư tăng lại (nạp, gia hạn) thì cảnh báo được "nạp lại". Việc trừ credit cũng kiểm tra ngay, không đợi tới đêm.
- Nhắc **3 ngày và 1 ngày** trước khi gói hết hạn (khoá: subscription + số ngày).
- Báo cho mọi `SUPER_ADMIN` một thông báo tổng hợp các đơn vị vừa hết credit (mỗi đơn vị/loại một lần mỗi chu kỳ).

### 16.4 AI hệ thống

- Root admin cấu hình ở `/admin/platform/ai`: Gemini hoặc DeepSeek, mô hình, khoá API (mã hoá bằng `Crypt`, lưu `system_settings.ai.system`, không bao giờ gửi về trình duyệt, chỉ hiện 4 ký tự cuối), bật/tắt, nút kiểm tra kết nối (miễn phí, không trừ credit).
- Thứ tự chọn khoá (`QuestionGenerator::resolve`): (1) trường bật Trợ lý AI và có khoá → dùng khoá của trường, **không trừ credit**; (2) AI hệ thống đang bật và đơn vị được phép (`organization_credits.allow_system_ai`, mặc định bật) → dùng khoá hệ thống, **trừ credit AI**; (3) còn lại → lỗi giải thích cần cấu hình gì.
- Nút "Kiểm tra kết nối" trong Cài đặt tổ chức chỉ thử khoá của trường, không bao giờ rơi sang AI hệ thống.
- Prop dùng chung `orgAi.run` cho giao diện biết sẽ chạy bằng gì và còn bao nhiêu credit AI (badge ở Kho đề và trong hộp thoại AI).

### 16.5 Tạo bộ đề từ file (AI)

Ở Kho đề (`/admin/problem-banks`) → **Tạo bộ đề từ file (AI)**: tải Word/PDF/ảnh hoặc dán nội dung (đọc chữ trong trình duyệt bằng `lib/documents.ts`; PDF scan và ảnh gửi nguyên tệp cho Gemini).
- Hai chế độ của `QuestionGenerator::systemPrompt`: `extract` (chép đúng các câu **đã có** trong đề, giữ nguyên lời, giữ đáp án của đề nếu chọn "giữ đáp án", câu không có đáp án thì AI tự giải; lấy tất cả hoặc N câu đầu, tối đa 100) và `generate` (soạn câu mới như cũ).
  `with_meta` yêu cầu thêm `set: {name, code, subject}`; máy chủ đổi mã gợi ý thành mã chưa dùng trong đơn vị.
- Người dùng duyệt nháp, sửa tên/mã/môn học, rồi `POST /admin/question-sets/from-file/save` tạo QuestionSet (CLASSICAL, DRAFT) và mọi câu qua `ClassicalQuestionWriter` trong **một transaction** (một câu sai → không tạo gì), ghi `bank.ai_import_save` vào lịch sử thao tác, chuyển tới bộ đề mới.
- Chế độ "Tự dán vào chatbot" vẫn có (prompt + dán JSON), không tốn credit.

### 16.6 Giao diện và quyền

- **Root admin** (ngữ cảnh nền tảng): `/admin/platform/credits` "Tài khoản & tín dụng": danh sách đơn vị (tìm kiếm, lọc gói / số dư thấp / đã hết, phân trang trên máy chủ) với gói, hạn dùng, số dư, lần nạp gần nhất; mỗi đơn vị: nạp / điều chỉnh (bắt buộc ghi chú, ghi `credits.topup` / `credits.adjust` vào lịch sử thao tác), đổi gói / gia hạn, bật/tắt AI hệ thống, sổ giao dịch phân trang. Hạn mức credit theo gói sửa ở Gói dịch vụ.
- **Quản trị đơn vị**: `/admin/saas-plans` hiện số dư và sổ giao dịch **của chính đơn vị** (chỉ đọc). Giảng viên thấy badge số credit AI ở Kho đề và hộp thoại AI.
- Mọi đường dẫn `/admin/platform/*` cần quyền `managePlans` (chỉ ngữ cảnh nền tảng); Super Admin đang "đứng trong" một trường cũng bị chặn (403) như quản trị trường.

### 16.7 Cấu hình AI & media

Root admin chỉnh ở `/admin/platform/ai-tuning` (`PlatformAiTuningController`, ghi `platform.ai_tuning` vào lịch sử thao tác), lưu ở `system_settings.ai.tuning` (`App\Support\AiTuning`), áp dụng không cần triển khai lại:

| Nhóm | Tuỳ chọn (mặc định) | Ai dùng, khi nào |
|---|---|---|
| Tần suất | khuôn mặt 0,5 khung/s, vật cấm 1, camera phụ 1, ảnh màn hình 0,2 (0,2–5; màn hình 0,05–2) | Agent đọc `GET /api/internal/v1/agent/config` (ký HMAC) lúc khởi động và mỗi 60 s; core không trả lời thì giữ bản tốt gần nhất (hoặc biến môi trường) |
| Ngưỡng | điểm vật thể 0,5; khớp mặt cosine 0,35 | như trên |
| Quy tắc N/M, thời gian chờ | vật cấm 2/3, 60 s; sai mặt 3/5, 120 s; nhiều người 2/3, 60 s | như trên; M tính theo khung **đã phân tích** |
| Mô hình vật thể | `ssdlite320_mobilenet_v3_large` (4 mô hình torchvision BSD; YOLO AGPL-3.0 chỉ khi dịch vụ dựng với `YOLO=1`) | Agent gửi `model` với mỗi `/v1/detect`; lưu mô hình mới thì core gọi `POST /v1/model` để nạp trước. Trang hiển thị mô hình đã cài theo `/health` của dịch vụ vật thể và từ chối mô hình chưa cài |
| Camera thí sinh | 1280×720, 15 khung/s, ≤ 900 kbps | FoxyClient nhận `media` trong `GET /student/exams/{id}` và `POST /student/realtime/session`, áp vào `getUserMedia` và LiveKit (`maxBitrate`, `maxFramerate`, contentHint `detail`, degradation `balanced`) từ lượt vào thi tiếp theo |
| Chia sẻ màn hình | trần 1280×720, 5 khung/s, ≤ 600 kbps, simulcast tắt | `getDisplayMedia` (max width/height) và LiveKit (contentHint `detail`, `maintain-resolution`); clip vi phạm lấy cấu hình nhỏ hơn từ đây |

Giới hạn hợp lệ nằm ở `AiTuning::rules()` (cùng giới hạn ở agent `agent/settings.py` và ở form). Nút "Khôi phục mặc định" điền giá trị mặc định vào form, bấm Lưu mới áp dụng. Chi tiết mô hình và giấy phép: `ai/README.md`.

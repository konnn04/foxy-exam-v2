# Công cụ giám thị: chat, vi phạm thủ công, clip, CSV, sinh trắc học

## Trang phiên thi `/admin/attempts/{id}` cập nhật realtime

Trang không polling. Nó mở một kết nối hub của kỳ thi (cùng loại trang Live dùng) và chỉ tải lại dữ liệu từ server
(`router.reload`) khi dòng của phiên này thay đổi: trạng thái, số vi phạm, `ev_seq` (một vi phạm vừa có thêm clip) hoặc
`chat_seq` (tin nhắn mới). Phiên đã kết thúc không mở kết nối.

Chi tiết một vi phạm chỉ mở khi giám thị bấm vào nó (hoặc vào bằng `?violation=ID`). Ảnh minh chứng là ảnh nhỏ, bấm để phóng to;
clip phát ngay trong khung, tự nhảy tới thời điểm vi phạm.

## Chat giám thị ↔ thí sinh

- Lưu DB bảng `attempt_messages` (nội dung, người gửi, vai trò, thời điểm). Chỉ gửi được khi phiên `IN_PROGRESS`, nhưng log đọc được mãi.
- Giám thị → thí sinh: core lưu rồi gọi ingest `POST /internal/v1/signal` (ký HMAC) với lệnh `CHAT`; lệnh đi cùng response của ingest như `WARN`.
- Thí sinh → giám thị: REST `POST /student/attempts/{id}/chat`; core gửi signal trường `cs` (id tin mới), hub đẩy `chat_seq` cho trang giám thị,
  trang tải tin mới hơn id đang có.
- Xuất log: `/admin/attempts/{id}/export/chat.csv`. Hộp chat ở trang Live (nút **Chat** trên ô thí sinh, chấm đỏ khi có tin mới) và trang phiên thi.

## Vi phạm thủ công

`POST /admin/attempts/{id}/violations` {severity, message} tạo vi phạm loại `MANUAL`, đã xác nhận ngay, tính điểm rủi ro như vi phạm khác;
`details.source = proctor` kèm tên người ghi.

## Xuất CSV (không có thống kê TP/FP/FN)

| Đường dẫn | Nội dung |
|---|---|
| `/admin/reports/{exam}/export/attempts.csv` | điểm, trạng thái, số vi phạm từng lượt |
| `/admin/reports/{exam}/export/violations.csv` | mọi vi phạm của kỳ thi |
| `/admin/attempts/{id}/export/violations.csv` | vi phạm một phiên |
| `/admin/attempts/{id}/export/chat.csv` | log chat |

UTF-8 có BOM (Excel đọc đúng tiếng Việt); ô bắt đầu bằng `= + - @` được thêm `'` để không chạy thành công thức.

## Clip quanh vi phạm

Hai loại, đều tuỳ chọn:

1. **Client tự quay (nhẹ, bật theo kỳ thi)** — tuỳ chọn *Quay clip quanh vi phạm* (`monitoring_config.violation_clips`, cần bật camera hoặc bắt buộc chia sẻ màn hình).
   Mỗi nguồn (camera, màn hình) có hai `MediaRecorder` chạy lệch nhau 5 giây, mỗi cái khởi động lại sau 10 giây, trên bản clone của track đã hạ độ phân giải
   (tối đa camera 640×360 / 10 fps, màn hình 1280×720 / 5 fps, ~300–450 kbps, và không vượt cấu hình media của nền tảng, `clipProfile` trong `lib/media.ts`). Khi có vi phạm, bộ ghi lâu nhất (đã có 5–10 giây hình) chạy thêm 5 giây rồi dừng:
   clip dài 10–15 giây, có ≥ 5 giây trước và 5 giây sau. Hai clip (camera, màn hình) được tải lên như bằng chứng (`video/webm`), rồi client gọi
   `POST /student/violation-clip` để gắn vào vi phạm (tìm theo loại + thời điểm ±3 giây, thử lại khi core chưa kịp lưu vi phạm). Giãn cách ≥ 15 giây giữa hai clip;
   vi phạm mức LOW không quay; vi phạm nằm trong cửa sổ clip đang quay dùng chung clip đó.
2. **Cắt từ bản ghi egress (theo yêu cầu giám thị)** — nút *Clip* trên từng khung của trình phát gọi record service
   `GET /v1/recordings/{id}/clip?from=&to=` (giây, tối đa 120): ffmpeg cắt đúng đoạn, lưu `clips/{id}/{from}-{to}.mp4`, lần sau lấy từ cache.
   Image `record` cần ffmpeg (đã thêm vào Dockerfile); biến `FFMPEG_PATH` nếu ffmpeg không nằm trong PATH.

## Trình phát đồng bộ

Camera, màn hình, camera phụ chạy trên **một đồng hồ chung** (play/pause, ±10 giây, thanh tua, tốc độ 0.5–4×). Mỗi video tự bám đồng hồ theo
`started_at` của bản ghi; lệch quá 0,6 giây thì tua lại; ở thời điểm không có bản ghi thì tạm dừng và báo rõ.

## Sinh trắc học

- **Đồng ý ở mỗi lần đăng nhập**: client hiện màn đồng ý (tick bắt buộc) sau đăng nhập và cả khi khôi phục phiên chưa có đồng ý.
  Server ghi `biometric_consents` (token, phiên bản chính sách, IP, user-agent, thời điểm) và middleware `biometric` từ chối
  (`403 BIOMETRIC_CONSENT_REQUIRED`) các endpoint xử lý sinh trắc học nếu token hiện tại chưa đồng ý: đăng ký khuôn mặt, bắt đầu thi, realtime session,
  camera phụ, QR đăng ký, yêu cầu đổi. Request không có bearer token thật (phiên web, test) không bị chặn. Tắt toàn bộ bằng `BIOMETRIC_CONSENT_REQUIRED=false`.
- Văn bản chính sách ở `App\Support\BiometricPolicy` (đổi `VERSION` khi sửa nội dung), trang công khai `/biometric-policy`.
- **Quản lý khuôn mặt toàn tổ chức** `/admin/faces`: số liệu, tìm kiếm + lọc, xem ảnh, khoá/mở khoá từng người hoặc hàng loạt, xoá, *Khoá tất cả*, cột đồng ý gần nhất.
- **Yêu cầu đổi khuôn mặt**: sinh viên (ảnh đã khoá) gửi lý do từ phòng chờ → thông báo cho giảng viên/admin → duyệt (mở khoá) hoặc từ chối kèm lý do → thông báo lại sinh viên.
- **Đăng ký chỉ bằng điện thoại**: phòng chờ không còn nút chụp từ webcam; thiếu ảnh thì tự hiện QR + liên kết sao chép được (token dùng một lần, băm, 15 phút,
  không cần đăng nhập trên điện thoại) → điện thoại mở `/m/face/{token}` → máy tính tự nhận (phòng chờ hỏi trạng thái mỗi 3 giây chỉ trong lúc QR đang mở).
  `POST /student/face/enroll` trả `403 phone_only` cho sinh viên.
- **Trang chụp nhiều góc** (`resources/js/pages/Public/FaceEnroll.tsx`, logic thuần ở `resources/js/lib/face-capture.ts`):
  - 5 bước × 2 ảnh: nhìn thẳng (|yaw|, |pitch| ≤ 10°), quay trái/phải (|yaw| 15–40°), ngẩng/cúi (|pitch| 10–30°); góc còn lại phải ≤ 15°.
    Dấu của yaw/pitch theo quy ước camera nên không cố định: bước đầu của mỗi trục nhận cả hai phía, bước thứ hai phải quay ngược phía bước đầu.
  - Điều kiện tự chụp: đúng một khuôn mặt (MediaPipe chạy `numFaces: 2` để thấy người thứ hai), hai mắt mở (blendshape `eyeBlink*` < 0,5), bề ngang mặt 30–85% khung,
    mặt không chạm mép, tâm mặt xê dịch < 2,5% giữa hai lần đo, đạt 3 lần đo liên tiếp (~10 lần đo/giây), cách ảnh trước ≥ 0,8 s. Vùng mặt thu nhỏ 96 px phải có
    độ sáng trung bình 45–225 và phương sai Laplacian ≥ 25 (chống mờ). Các ngưỡng này cần chỉnh theo thử nghiệm trên máy thật.
  - Cắt quanh khung landmark với lề 45% mỗi phía, tối đa 640 px, JPEG 0,9, trên điện thoại (ảnh gửi đi không bị lật gương; preview thì lật).
  - MediaPipe: thư viện JS là gói `@mediapipe/tasks-vision` (cùng phiên bản 1.0.1 với client, Vite tách thành chunk riêng chỉ tải ở trang này); wasm lấy từ
    jsDelivr cùng phiên bản, model `face_landmarker.task` từ storage.googleapis.com. Không chép asset vào `server/public` để image server không phình thêm ~10 MB.
    Máy chủ không ra được Internet công cộng: đặt `VITE_MEDIAPIPE_BASE` lúc build trỏ tới thư mục tự host chứa `wasm/` và `face_landmarker.task`
    (có thể lấy từ `client/public/mediapipe` sau `node client/scripts/sync-mediapipe.mjs`). Thử GPU trước, lỗi thì CPU.
  - Trước khi gửi: hộp thoại chính sách sinh trắc học + ô tick bắt buộc → gửi `frames[]`, `meta`, `agree`, `consent_version` trong một request.
  - Ngôn ngữ theo `navigator.language` (vi/en), có nút đổi; gửi `Accept-Language` để thông điệp lỗi của API cùng ngôn ngữ.
- **Máy chủ** (`FaceEnrollPhoneController::submit`, `FaceReference::enrollSet`): 5–12 ảnh, mỗi ảnh qua `/v1/embed` (đúng một mặt, điểm ≥ 0,7); ảnh hỏng bị loại và
  trả `rejected` (số thứ tự) để chụp lại; cần ≥ 5 ảnh đạt và ≥ 1 ảnh nhìn thẳng. Ảnh nhìn thẳng thẳng nhất → `faces/{id}.jpg`; cả bộ ở `faces/{id}/{n}.jpg`
  + `set.json` (tư thế, ảnh tham chiếu, embedding chuẩn hoá). Ghi `biometric_consents` (`source = phone-enroll`). Khoá theo người dùng (cache lock) chống gửi trùng.
- **Agent so nhiều góc**: `GET /api/internal/v1/agent/attempts/{id}/face-embeddings` trả embedding của bộ ảnh (404 khi chỉ có một ảnh).
  Agent nhúng lại ảnh tham chiếu bằng dịch vụ khuôn mặt hiện tại rồi thêm các embedding đã lưu; similarity của một khung = cosine lớn nhất với các tham chiếu,
  embedding khác số chiều (đổi model) bị bỏ qua. Core cũ không có endpoint này → agent dùng đúng một ảnh như trước.

## Thông báo trong hệ thống

Bảng `user_notifications`; `App\Support\Notify::to()/staff()`. Chuông ở thanh trên của trang quản trị tải khi mở trang, khi cửa sổ lấy lại focus và khi mở menu
(không có kênh push tới trang quản trị, không dùng timer). Hiện phát sinh từ: yêu cầu đổi khuôn mặt và quyết định duyệt.

## Bổ sung

- **Chấm tay** `/admin/attempts/{id}/grading`: các câu tự luận, trả lời ngắn, điền chỗ trống chờ chấm; điểm bị chặn ở mức tối đa của câu, tổng điểm của phiên được tính lại
  (câu tự chấm + chấm tay + bài lập trình), sinh viên được thông báo và thấy nhận xét trong *Xem lại*.
- **Xem lại của sinh viên**: `is_allow_review = false` chặn hẳn (403), `is_hide_score = true` ẩn điểm tổng, điểm từng câu và đúng/sai trong Dashboard, nộp bài và xem lại.
- **Chuỗi băm nhật ký vi phạm**: mỗi vi phạm lưu `chain_hash = sha256(hash_trước | phiên | loại | mức độ | giây | client_event_id)`; chi tiết, duyệt và clip không nằm trong chuỗi vì đổi được hợp lệ.
  `GET /admin/attempts/{id}/verify-chain` báo `ok` hoặc vi phạm đầu tiên bị đứt.
- **Thiết bị**: Rust `system_info` / `system_load`; CPU/RAM gửi theo heartbeat 5 giây. Trang phiên thi hiện tên máy, hệ điều hành, CPU, RAM, IP, mã thiết bị (băm) và cảnh báo
  nếu cùng mã với thí sinh khác trong kỳ thi.
- **Vật cấm theo kỳ thi**: `monitoring_config.prohibited_labels` (10 lớp COCO ở `App\Support\ProhibitedObjects`); bỏ chọn hết = bộ mặc định.
- **Liveness**: `LivenessChallenge` trong `vision-core.ts` (kiểm thử bằng `npx vite-node scripts/vision-core.test.ts`).
- **Hàng đợi bài làm offline**: `answerQueue.ts`, giữ trong localStorage, chỉ gửi câu trả lời mới nhất của mỗi câu, gửi lại khi có mạng, trước khi nộp bài phải gửi hết.

# FoxyClient — exam flow

```
Dashboard ──pick exam──▶ exam window (lobby) ──"Bắt đầu"──▶ exam screen ──submit / force-end──▶ Dashboard
                          │ device check, no attempt yet      │ attempt + clock, guard, realtime, LiveKit
```

1. **Pick an exam** (`windows/Main.tsx`): only stores a *pending exam* and shows the exam window. No attempt exists yet, so the
   exam clock does **not** run during setup.
2. **Lobby** (`components/ExamLobby.tsx`): server reachable + clock skew, exam open / enrolled / AI available (`GET /student/exams/{id}`),
   exactly one display, no banned app (Rust monitor), camera preview, microphone level meter, optional screen share.
   Required checks block the *Bắt đầu* button; each shows how to fix it. Camera is required when the exam has `ai_face_check`,
   mic when `require_mic`; screen sharing is recommended, not blocking (WebView support varies).
3. **Start** → `POST /student/exams/{id}/start` (creates or resumes the attempt) → paper (`take` for classical, `paper` for coding).
4. **Runtime** (`lib/examRuntime.ts`, one hook used by both exam windows):
   * `RealtimeClient` (`lib/realtime.ts`): one batched request per ~1 s (heartbeat with focus / fullscreen / camera / screen, violations,
     keystroke op-logs), idempotent `seq` persisted per attempt and re-synced with `GET /rt/ingest/v1/state`, gzip, retry with backoff,
     token refresh on 401, server-driven `next_flush_ms`. If the server has no realtime plane (`REALTIME_DISABLED`) or the DEV bypass
     `realtime` is on, violations / op-logs use the plain REST endpoints.
   * LiveKit: the camera / screen captured in the lobby are published to the exam room (`lib/media.ts`); the record service starts
     egress by itself. Resolution, frame rate, bitrate and simulcast follow the `media` profile of the exam detail / realtime
     session (platform setting, SYSTEM_GUIDE §16.7), remembered in localStorage. A capture that stops mid-exam is reported as a violation and flips `camera` / `screen` in the heartbeat.
   * Proctor commands arrive on the batch response: `WARN` → banner, `PAUSE` / `RESUME` → paper covered / uncovered,
     `FORCE_END` or `end: true` → the attempt is closed server-side and the window returns to the dashboard.
5. **Question types** (`windows/ExamClassic.tsx`): single / multiple choice, true-false, fill-in-the-blank (`[1] [2]` markers become inputs,
   answer = JSON array in `answer_content`), short answer, essay (word limits; audio/file modes show a "not supported yet" notice),
   groups with text / image / audio passages (limited listens, optional seeking). Answer keys never reach the client.

## Dev bypass (testing without a proctoring-grade machine)

Only in dev builds (`pnpm dev` / `pnpm tauri dev`): `lib/dev.ts` returns `false` for every flag when `import.meta.env.DEV` is false,
so a released client cannot enable them whatever is in `localStorage`.

* Floating **DEV** button (lobby + exam windows) toggles: skip lobby · no camera · no screen · ignore extra monitors / banned apps /
  keyboards · REST instead of realtime · ignore a failing health check. Choices persist in `localStorage`.
* Or preset them: `VITE_FOXY_DEV_BYPASS=all` (or `setup,camera,devices`) in `client/.env.development.local`.
* Kiosk lockdown (fullscreen, always-on-top, shortcut blocking) is already off in dev builds.
* The exam header shows `DEV bypass: …` while any flag is active, so test runs are never mistaken for real ones.
* Server side: `AI_ENFORCE=false` lets exams that ask for face monitoring start when no AI worker exists.

Config: `client/.env.example`. Verification of the batching client against a real stack: `bash realtime/scripts/smoke.sh`.

## Giám sát, khoá thi và chạy code (cập nhật)

- Mọi request của cửa sổ thi gửi `X-Foxy-Attempt`; server chọn đúng lượt thi nên thi lại không ghi đè lượt cũ.
- Rời phòng/mất kết nối quá 5 phút: client coi là vắng, server (`attempts:sweep`, chạy mỗi phút qua Laravel Scheduler) đóng lượt thi với `ended_reason=ABSENT`. Ngưỡng mặc định 5 phút, chỉnh theo kỳ thi hoặc theo trường (`offline_minutes`, 0 = không tự đóng).
- Hết thời lượng: máy chủ là đồng hồ chuẩn. Quá hạn 60 giây thì `save-answer` trả 409 `TIME_UP` và bài được nộp với các câu đã lưu (`ended_reason=TIME_UP`); lượt nào không gửi nộp bài cũng được `attempts:sweep` thu. `end_time` của kỳ thi chỉ chặn lượt mới, không cắt giờ người đang làm.
- Đóng cửa sổ thi/Alt+F4 chỉ phát `exam://close-requested`; UI hiện hộp xác nhận, nút thoát mở sau 5 giây. Thoát thật gọi `runtime.end()` (tắt camera, guard, realtime).
- Mất camera hoặc dừng chia sẻ màn hình (khi kỳ thi yêu cầu) sẽ che bài thi và cho nút bật lại.
- `allowed_apps` (mặc định `devenv`, `code`) chỉ áp dụng cho kỳ thi lập trình: các app này không bị ép on-top/đổi cửa sổ; app khác vẫn ghi nhận.
- MediaPipe FaceLandmarker: `pnpm sync:mediapipe` chép wasm + model vào `public/mediapipe`; delegate chọn ở Cài đặt (tự động GPU → CPU).
- Chạy thử code dùng trình biên dịch có sẵn trên máy (g++, clang++, MSVC, Python, Java) qua `runner_toolchains` / `runner_run`.
- Màn giám sát: `GET /admin/exams/{id}/live-video` cấp token LiveKit ẩn, chỉ subscribe; tile hiển thị camera hoặc màn hình của thí sinh.

## Soạn code, terminal và hiển thị (cập nhật)

- Mọi sao chép / dán / cắt / kéo thả văn bản bị chặn trong cửa sổ thi trừ khi kỳ thi tắt `prevent_paste` (mặc định bật, áp dụng cả trắc nghiệm lẫn lập trình, kể cả 1 ký tự). Mỗi lần cố dán ghi một vi phạm `BULK_PASTE`.
- Các sự kiện trùng (cùng loại, cùng tiến trình hoặc nội dung trong 2 giây) chỉ ghi một lần.
- "Chạy" mở terminal tích hợp (`Terminal.tsx`): chương trình chạy bằng trình biên dịch của máy với stdin/stdout nối ống, kết quả đẩy về cửa sổ qua sự kiện `runner://data`, `runner://exit`; thí sinh gõ dữ liệu ngay trong terminal. Không mở console của hệ điều hành. Lệnh Rust: `runner_session_start/write/close_stdin/kill`. Lưu ý C/C++ dùng `printf`/`scanf` bị đệm khi chạy qua ống; `cout`/`cin` tự xả trước khi đọc.
- Đề bài, câu hỏi, đáp án hiển thị Markdown có GFM và công thức LaTeX (`$x^2$`, `$$...$$`); code có tô màu cú pháp (Prism). Server dùng cùng bộ ở trình soạn bài toán, xem trước câu hỏi và xem bài làm.
- Có thể kéo thả đổi độ rộng: khung đề bài / code, chiều cao terminal (client) và cột của mọi bảng `FxList` (server), nhớ theo máy.

## Tuỳ chọn giám sát và quan hệ phụ thuộc

Một tuỳ chọn phụ không bao giờ bật khi tuỳ chọn chính tắt (`App\Support\MonitoringConfig::normalize`, áp dụng khi lưu kỳ thi; form cũng khoá và tắt theo):

| Chính | Phụ |
|---|---|
| `ai_face_check` (camera + MediaPipe trên máy thí sinh) | `ai_identity` (xác thực sinh viên, cần dịch vụ khuôn mặt), `ai_objects` (vật cấm, cần dịch vụ vật thể) |
| `extra_camera` = `optional` / `required` | `extra_camera_objects` (vật cấm qua camera phụ), `extra_camera_spot_check` (kiểm tra ngẫu nhiên) |

Một tính năng AI chỉ bật được khi dịch vụ của nó trả lời ping (`GET /health`); tính năng đã bật từ trước giữ nguyên khi dịch vụ chập chờn. Kỳ thi cần dịch vụ nào mà dịch vụ đó offline thì thí sinh chưa vào thi được (`AI_ENFORCE=false` bỏ chặn này).

## Sinh trắc học khuôn mặt

Xác thực sinh viên so camera với ảnh tham chiếu của chính sinh viên (`users.face_photo`, lưu riêng tư, không bao giờ công khai). Sinh viên chưa có ảnh được yêu cầu đăng ký bằng điện thoại: phòng chờ hiện mã QR tới trang `/m/face/{token}` chụp nhiều góc (xem `SYSTEM_GUIDE.md` §9; webcam không còn dùng để đăng ký); đăng ký xong ảnh bị **khoá** để không đổi giữa chừng. Giảng viên xem, tải ảnh lên thay, khoá/mở khoá hoặc xoá ở trang người dùng (`/admin/users/{id}`); form kỳ thi cho biết khóa học có bao nhiêu sinh viên đã đăng ký.

## Phân tích ánh mắt và tốc độ MediaPipe

- `LOOKING_AWAY`: đầu quay lệch (> 25° ngang hoặc > 20° dọc) quá 6 s.
- `GAZE_AWAY`: đầu thẳng nhưng mắt liếc ra ngoài (blendshape eyeLook, ngưỡng 0,45) quá 4 s; nội dung ghi hướng liếc (ngang / lên / xuống).
- Mắt bị che hoặc nhắm (cả hai blink > 0,6) cũng tính là không nhìn màn hình khi che bài.
- Tốc độ: GPU 15 khung/giây, CPU 5 khung/giây (chọn theo delegate chạy được).

## Che bài, chia sẻ màn hình, tắt ứng dụng cấm

- Không nhìn màn hình / mất mặt quá 1,5 s → bài bị **che bằng nền đặc** kèm lời nhắc (bỏ che sau 0,6 s nhìn lại). Mọi lớp che khác (tạm dừng, khoá, mất camera, chụp điện thoại) cũng là nền đặc: không dùng CSS `blur` / `backdrop-blur` vì rất chậm trên máy yếu.
- Chia sẻ màn hình trên Windows chọn cả màn hình tự động, không qua hộp chọn (xem `CLIENT_SECURITY.md` mục 3.4).
- Phòng chờ, mục "Ứng dụng bị cấm": nút "Tắt các ứng dụng này" (và nút "Tắt" từng ứng dụng khi có nhiều) hỏi xác nhận rồi gọi `monitor_kill_process` cho mọi PID trùng tên, sau đó kiểm tra lại. Rust từ chối PID ≤ 4 và chính app. Lỗi quyền (`access_denied:`) → hướng dẫn chạy FoxyClient bằng quyền quản trị hoặc tự đóng ứng dụng.
- Mục "Môi trường máy": trên Windows cảnh báo (không chặn) khi app không chạy với quyền quản trị (`is_elevated`, xem `CLIENT_SECURITY.md` mục 3.3).

## Camera mở rộng (điện thoại)

Cấu hình `extra_camera`: `off` | `optional` | `required`.

1. Phòng chờ tự tạo liên kết (`POST /student/exams/{id}/mobile-camera`) và hiện mã QR. Token chỉ lưu dạng SHA-256 (`mobile_camera_tokens`), gắn với (sinh viên, kỳ thi) rồi gắn vào lượt thi khi bắt đầu; hết hạn khi nộp bài.
2. Điện thoại mở `/m/camera/{token}`, bật camera và đổi token lấy thông tin LiveKit (`POST /api/v1/public/mobile-camera/{token}/exchange`). Nó phát vào **phòng riêng** `cam2-{user}-{exam}` và ở đó suốt kỳ thi (không đổi phòng); điện thoại không xem được ai. Mất kết nối thì trang tự kết nối lại; liên kết hết hạn (410) thì hiện "đã kết thúc".
3. Máy tính vào cùng phòng với tư cách người xem (chỉ subscribe): phòng chờ hiện hình xem trước, cửa sổ thi tiếp tục xem điện thoại (khung "Camera phụ" cạnh camera chính). Tín hiệu kết nối là sự kiện LiveKit, không polling.
4. Phòng chờ gửi một ảnh từ điện thoại tới `POST /student/exams/{id}/mobile-camera/verify`: dịch vụ vật thể phải thấy người và laptop (bỏ qua nếu chưa có dịch vụ AI). Điện thoại nên đặt nằm ngang, vuông góc (90°) với laptop. Chế độ `required` khoá nút Bắt đầu tới khi đạt.
5. Khi lượt thi bắt đầu, core (`MobileCameraController::bind` và `ack`) nhờ record service ghi hình điện thoại thành `camera2` từ phòng riêng (`POST /internal/v1/egress/start`, `kind=camera2`, `room=cam2-…`, `identity=phone`); kết nối lại không tạo bản ghi thứ hai.
6. Trong giờ thi: mất điện thoại → vi phạm `PHONE_DISCONNECTED` (và che bài nếu bắt buộc); `extra_camera_objects` → supervisor agent phân tích khung hình điện thoại mỗi giây (xem `ai/README.md`); `extra_camera_spot_check` → ngẫu nhiên (6–14 phút đầu, rồi 8–18 phút) hiện đếm ngược 10 s yêu cầu nhìn camera phụ, MediaPipe chạy trên khung điện thoại, dưới 40% khung hình nhìn vào thì ghi `SPOT_CHECK_FAILED`.
7. Trang điện thoại có nút **Tắt màn hình** (lớp phủ đen, camera vẫn chạy) và Wake Lock.

## Ảnh minh chứng

Mỗi vi phạm cần ảnh có tối đa 3 ảnh (`details.evidence`): **màn hình**, **camera chính**, **camera phụ** (chụp từ video điện thoại đang xem). `violations.evidence_id` là ảnh sát nhất với loại vi phạm. Trang phiên thi của giám thị hiện cả ba ảnh; phần video chỉ hiện nguồn đã được ghi hoặc kỳ thi yêu cầu.

## Precheck có chữ ký và khoá phiên

1. Phòng chờ chạy các kiểm tra (mạng, kỳ thi, màn hình, **môi trường máy**, ứng dụng cấm, camera, khuôn mặt, camera phụ, micro, màn hình).
   "Môi trường máy" lấy từ Rust `env_check` (`client/src-tauri/src/env_check.rs`): máy ảo (CPUID vendor, chuỗi SMBIOS, driver guest;
   bit hypervisor đơn lẻ không tính vì Windows bật VBS/WSL2 cũng có), Remote Desktop, hệ điều hành, thời điểm khởi động.
2. Bấm **Bắt đầu** → `POST /student/exams/{id}/precheck` gửi kết quả + môi trường (camera đang dùng, camera ảo thấy được, thiết bị capture, số màn hình).
   Máy chủ (`App\Support\Precheck`) xét lại theo chính sách kỳ thi: `allowed_os`, `block_vm`, `block_virtual_camera` (chỉ xét camera đang dùng, các camera ảo khác chỉ được lưu lại), điều khiển từ xa (luôn chặn),
   các mục bắt buộc. Mọi lần kiểm tra được lưu ở `exam_prechecks` (cả lần bị từ chối); lần đạt nhận mã dùng một lần, hết hạn sau 15 phút, gắn với máy.
3. `POST /start` (lượt mới **và** vào lại) bắt buộc có mã đó (`428 PRECHECK_REQUIRED` nếu thiếu). Mỗi lần vào, máy chủ đổi **khoá phiên**
   (`session_key`, lưu băm ở `exam_attempts.session_token`); app gửi lại qua header `X-Foxy-Session` và chỉ giữ trong `sessionStorage`,
   nên mất khi tắt app hoặc khởi động lại máy.
4. `take`, `save-answer`, `submit`, `realtime/session` từ chối khoá cũ bằng `428`: cửa sổ cũ bị che bài và đưa về precheck,
   câu trả lời chưa gửi được giữ lại. Vào lại với thời điểm khởi động khác → vi phạm `DEVICE_RESTARTED`; đổi IP → `IP_CHANGED` (một lần mỗi địa chỉ).
5. Đăng nhập bằng mã phòng cũ (`/student/login`) bị đóng khi bật precheck (`426 CLIENT_OUTDATED`).

Tắt: `PRECHECK_REQUIRED=false`. Máy dev dùng nút DEV: `PRECHECK_ALLOW_DEV=true` (mặc định bật khi `APP_ENV=local`).

# FoxyExam Client: chống sửa đổi và dịch ngược (nói thật)

Tài liệu này nói rõ app desktop (Tauri v2) **làm được gì và không làm được gì** trước một người muốn sửa app để gian lận, và những lớp bảo vệ đã bật.

## 1. Kết luận trước

Không có app desktop nào chặn được một người quyết tâm, có quyền admin trên chính máy của họ. Họ có thể đọc bộ nhớ, sửa file, chạy app trong máy ảo, chặn và sửa request. Mục tiêu thực tế là:

1. Làm việc sửa app **tốn công** hơn nhiều so với lợi ích (đa số thí sinh không làm được).
2. **Không tin** bất cứ điều gì client tự khai: mọi quyết định quan trọng nằm ở máy chủ.
3. Để lại **dấu vết** cho giám thị và AI xem lại.

Phòng tuyến thật nằm ở máy chủ (xem `docs/SYSTEM_GUIDE.md` mục 4, 5, 10):

- **Precheck do máy chủ ký** (`POST /student/exams/{id}/precheck`): máy chủ tự kết luận từ dữ liệu môi trường, client chỉ gửi số liệu; vào thi cần token đã ký, hết hạn sau `PRECHECK_TTL_MINUTES`.
- **Khoá phiên** (`X-Foxy-Session`): mỗi lượt thi gắn với một khoá do máy chủ cấp, đổi máy/khởi động lại phải precheck lại.
- **Đồng hồ máy chủ**: thời gian làm bài, hạn nộp, tự thu bài (`attempts:sweep`) đều tính ở máy chủ, sửa giờ máy không có tác dụng.
- **Giám sát người + AI**: camera, màn hình, camera điện thoại, vi phạm và clip minh chứng được giám thị/AI xem lại. Một client bị sửa để "im lặng" vẫn lộ ra qua việc thiếu tín hiệu (mất heartbeat, không có hình) và bị gắn cờ.

## 2. Tauri cho gì, không cho gì

| Phần | Bảo vệ có được | Giới hạn |
|---|---|---|
| Rust (`src-tauri`) | Biên dịch ra mã máy, `profile.release`: `lto = true`, `codegen-units = 1`, `opt-level = 3`, `strip = true` (bỏ symbol), `panic = "abort"`. Dịch ngược khó hơn nhiều so với JS. | Vẫn dịch ngược được bằng IDA/Ghidra; vẫn patch được file `.exe`. |
| Frontend (React, `dist/`) | Được nhúng (nén) vào trong file `.exe`, không nằm rời trên ổ đĩa. Bản phát hành không có source map, đã minify. | Trích xuất lại được bằng công cụ có sẵn; JS minify vẫn đọc được. Mọi thứ trong JS (logic giám sát, ngưỡng AI) coi như công khai. |
| DevTools | Tắt trong bản release: crate `tauri` không bật feature `devtools` (`Cargo.toml`), không có lời gọi `open_devtools`. Chuột phải → Inspect không có. | Có thể bật lại bằng cách sửa và build lại app, hoặc gắn debugger từ ngoài vào WebView2. |
| Cập nhật | Bộ cài cập nhật được ký minisign; app từ chối bản không khớp `pubkey` (xem `docs/CLIENT_RELEASE.md`). | Chỉ bảo vệ kênh cập nhật, không chống được người tự sửa bản đã cài. |
| Bí mật trong app | Không có. App không chứa khoá bí mật nào; mọi token đều do máy chủ cấp theo phiên và hết hạn ngắn. | Đừng bao giờ thêm khoá/secret vào client (`VITE_*` đều nằm trong JS). |

## 3. Các lớp đã bật

### 3.1 Bắt buộc phiên bản tối thiểu (máy chủ)

- Client gửi `X-Foxy-Client: <version>` trong **mọi** request tới API (`client/src/lib/api.ts`, version lấy từ `package.json` qua `define` của Vite, CI ghi version phát hành vào đó trước khi build).
- Máy chủ: `FOXY_MIN_CLIENT_VERSION` (env) → `config('foxy.client.min_version')`. Để trống = tắt.
- Middleware `App\Http\Middleware\RequireClientVersion` gắn trên toàn bộ nhóm `/api/v1/student/*`: thiếu header, header sai định dạng hoặc version thấp hơn (so sánh semver, `0.1.10 > 0.1.9`) → **HTTP 426** `{error_code: "CLIENT_OUTDATED", message, min_version, client_version}`.
- Client nhận 426 → hộp thoại "Cần cập nhật FoxyExam Client" → mở cửa sổ cập nhật và chạy kiểm tra (`client/src/lib/clientVersion.ts`).
- Test: `server/tests/Feature/ClientVersionTest.php` (nằm trong bộ test bắt buộc của `server-ci.yml`).

Cách dùng an toàn:

1. Phát hành bản mới, chờ job release xanh, kiểm tra `latest.json` (xem `CLIENT_RELEASE.md` mục 7).
2. Rồi mới đặt `FOXY_MIN_CLIENT_VERSION=<bản mới>` trên máy chủ. Đặt trước khi có bản phát hành = khoá mọi thí sinh lại.
3. Không nâng giữa một ca thi: thí sinh đang thi sẽ bị chặn và app tự cập nhật, khởi động lại.

**Đây không phải hàng rào bảo mật**: header giả được dễ dàng. Mục đích là đưa thí sinh trung thực ra khỏi các bản có lỗi đã biết hoặc thiếu kiểm tra mới. Các bản 0.1.1 trở về trước không gửi header, nên bật cấu hình này với bất kỳ giá trị nào cũng chặn chúng.

### 3.2 Bản build phát hành

- `client/vite.config.ts`: `build.sourcemap: false` (cũng là mặc định, ghi rõ để không ai bật lại).
- DevTools tắt trong release (mục 2).
- Rust: profile release như mục 2.

### 3.3 Chạy với quyền quản trị (Windows)

- Bản release nhúng manifest `client/src-tauri/windows-admin.manifest` (`requestedExecutionLevel=requireAdministrator`, giữ phụ thuộc Common Controls v6 như manifest mặc định của Tauri để hộp thoại không hỏng). `build.rs` chỉ dùng manifest này khi `PROFILE=release`; `pnpm tauri dev` / `cargo test` vẫn chạy không cần terminal quản trị.
- Lý do: tắt được ứng dụng cấm đang chạy với quyền quản trị, hook bàn phím không bị UIPI chặn với cửa sổ nâng quyền.
- Lệnh `is_elevated` (Rust, `GetTokenInformation(TokenElevation)`): phòng chờ cảnh báo (không chặn) khi app không chạy với quyền quản trị.
- Hệ quả cần biết:
  - Mỗi lần mở app có hộp UAC. Tài khoản thường phải nhập mật khẩu quản trị; khi đó app chạy dưới tài khoản quản trị, nên `%LOCALAPPDATA%` (dữ liệu WebView2, phiên đăng nhập) là của tài khoản đó, không phải của thí sinh.
  - Cập nhật: bộ cài NSIS (`installMode: passive`) được chạy từ tiến trình đã nâng quyền nên kế thừa quyền, không hỏi thêm; app khởi động lại sau cập nhật cũng đã nâng quyền.
  - WebView2 chạy được khi nâng quyền (Microsoft không khuyến khích nhưng hỗ trợ). Không trộn bản nâng quyền và không nâng quyền trên cùng thư mục dữ liệu: dùng bản release cho thi thật.
  - Kéo-thả từ Explorer (không nâng quyền) vào app bị Windows chặn (UIPI).
- Kiểm tra thủ công (chưa tự động hoá được): `pnpm tauri build`, chạy bộ cài, mở app → có UAC; phòng chờ không còn cảnh báo quyền quản trị; hộp thoại xác nhận vẫn hiển thị đúng; cập nhật thử từ bản cũ lên bản mới.

### 3.4 Chia sẻ màn hình không qua hộp chọn (Windows)

`getDisplayMedia` của WebView2 mặc định mở hộp chọn nguồn. `tauri.conf.json` đặt `additionalBrowserArgs` (giống hệt nhau cho **mọi** cửa sổ: các cửa sổ dùng chung một môi trường WebView2, tham số khác nhau thì cửa sổ sau không tạo được; test `browser_args_identical_across_windows` kiểm tra điều này):

- `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required`: giá trị mặc định của wry, phải giữ vì đặt `additionalBrowserArgs` là thay thế nó.
- `--use-fake-ui-for-media-stream`: Chromium bỏ qua giao diện xin quyền / chọn nguồn, `getDisplayMedia` lấy cả màn hình, camera / micro được cấp ngay (vẫn theo `deviceId` mà app yêu cầu).
- `--auto-select-desktop-capture-source="Entire screen"`: dự phòng; chọn nguồn có tên đúng như vậy trong hộp chọn. Tên này theo ngôn ngữ của WebView2 (Windows tiếng Việt có thể khác), khi không khớp thì hộp chọn hiện như cũ.

`ScreenCaptureStarting` của WebView2 (`webview2-com`) chỉ cho huỷ hoặc đánh dấu đã xử lý, không chọn được nguồn, nên không dùng. Kỳ thi bắt buộc một màn hình nên "cả màn hình" là màn hình chính. Linux / macOS: hộp chọn của hệ điều hành vẫn hiện.

Chưa kiểm chứng tự động. Kiểm tra thủ công trên Windows: phòng chờ → "Chia sẻ màn hình" → không có hộp chọn, mục màn hình báo "Đã chia sẻ toàn màn hình", giám thị thấy đúng màn hình; camera vẫn đổi được giữa các thiết bị. Nếu Chromium trong WebView2 bỏ qua cờ, hành vi trở lại như cũ (hộp chọn). Nếu cờ gây lỗi, xoá nó khỏi cả 5 cửa sổ.

## 4. Những gì cố ý KHÔNG bật

### 4.1 Làm rối mã JS (obfuscation)

Không bật. Lý do:

- Các plugin như `vite-plugin-javascript-obfuscator` biến đổi cả code chạy trong worker và code gọi WASM. MediaPipe (`@mediapipe/tasks-vision`, `tasks-audio`) nạp glue Emscripten bằng `importScripts`/thẻ `<script>` và gọi hàm theo tên; LiveKit có worker riêng. Làm rối dễ làm hỏng chúng một cách im lặng: camera AI không báo lỗi mà chỉ không phát hiện gì, tức là giám sát tắt mà không ai biết.
- Code bị làm rối chạy chậm hơn rõ rệt (string array, control-flow flattening) trong khi app đã chạy AI trên CPU của thí sinh.
- Lợi ích nhỏ: người đủ trình để sửa app vẫn đọc được code đã làm rối, và máy chủ không tin client (mục 1).

Nếu sau này vẫn muốn bật: chỉ áp cho chunk của app (loại trừ `node_modules`, `@mediapipe`, `livekit-client`, worker), tắt `controlFlowFlattening`/`selfDefending`, rồi chạy lại toàn bộ `docs/LINUX_TEST.md` và một ca thi thử có camera, micro, camera điện thoại.

### 4.2 Content Security Policy

`tauri.conf.json` vẫn để `"csp": null`. Một CSP sai sẽ chặn im lặng camera/AI/LiveKit **trong lúc thi**, nguy hiểm hơn lợi ích của nó, và không thể kiểm chứng an toàn khi chưa chạy app thật qua mọi luồng. Thêm nữa, các địa chỉ realtime (ingest, evidence upload, LiveKit) do máy chủ trả về lúc chạy (`/student/realtime/session`), khác nhau theo từng nơi triển khai (`RT_INGEST_URL`, `LIVEKIT_PUBLIC_URL`).

CSP đề xuất cho bản triển khai chính thức (thay `api.example`, `rt.example`, `livekit.example` bằng host thật):

```json
"csp": {
  "default-src": "'self'",
  "script-src": "'self' 'wasm-unsafe-eval'",
  "worker-src": "'self' blob:",
  "style-src": "'self' 'unsafe-inline'",
  "img-src": "'self' data: blob: https://api.example",
  "media-src": "'self' blob: mediastream:",
  "font-src": "'self' data:",
  "connect-src": "'self' ipc: http://ipc.localhost https://api.example https://rt.example wss://rt.example https://livekit.example wss://livekit.example https://*.ingest.sentry.io"
}
```

Ghi chú:

- `'wasm-unsafe-eval'`: MediaPipe biên dịch WASM. Nếu glue Emscripten cần `eval`/`new Function`, sẽ phải thêm `'unsafe-eval'` (kiểm tra console khi chạy thử).
- `style-src 'unsafe-inline'`: React/KaTeX/Tailwind đặt style inline.
- `ipc:` và `http://ipc.localhost`: kênh IPC của Tauri v2 (Windows dùng `http://ipc.localhost`). Tauri tự thêm nonce/hash cho script của nó khi CSP được đặt.
- `img-src`: ảnh câu hỏi/khuôn mặt từ `/storage/...` của API. Nếu lưu ảnh trên S3/CDN, thêm host đó.
- `https://*.ingest.sentry.io`: chỉ khi build có `VITE_SENTRY_DSN`.

Cách bật an toàn: đặt CSP ở bản build nội bộ, chạy đủ: đăng nhập → đăng ký khuôn mặt → phòng chờ (camera, micro, màn hình, camera điện thoại) → thi trắc nghiệm và lập trình → vi phạm có clip → giám thị xem trực tiếp (LiveKit) → nộp bài, với console WebView mở (bản dev). Không có lỗi `Refused to ...` thì mới đưa vào `tauri.conf.json`.

## 5. Ký số Windows (Authenticode)

Tuỳ chọn, xem `docs/CLIENT_RELEASE.md` mục 9. Ký Authenticode giúp Windows/SmartScreen và phần mềm diệt virus tin bộ cài, và cho phép kiểm tra bộ cài có bị thay thế trên đường phân phối hay không. Nó không ngăn được người dùng sửa bản đã cài.

## 6. Việc có thể làm thêm (chưa làm)

- Máy chủ ghi `X-Foxy-Client` vào mỗi lượt thi để giám thị thấy thí sinh dùng bản nào.
- Kiểm tra tính toàn vẹn ở phía Rust (hash của chính `.exe` gửi kèm precheck). Chỉ làm khó thêm, vẫn giả được, và cần danh sách hash hợp lệ theo từng bản phát hành.
- Bật CSP theo mục 4.2 sau khi chạy thử.

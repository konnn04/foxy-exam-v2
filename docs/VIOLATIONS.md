# Cơ chế ghi nhận vi phạm

Nguồn sự thật: `server/app/Support/ViolationCatalog.php` (phân loại duyệt), `realtime/internal/events/events.go` và
`EventsController::VIOLATION_TYPES` (danh sách chấp nhận). Nhãn tiếng Việt: `server/resources/js/components/foxy/domain.ts`.

## Quy tắc duyệt

- **Tự xác nhận (`is_reviewed = true` ngay khi tạo)**: sự việc client tự quan sát được, không phụ thuộc xác suất.
- **Chờ giám thị duyệt**: phát hiện dựa trên AI / ước lượng / phán đoán (khuôn mặt, ánh nhìn, vật thể).
- Loại chưa được phân loại mặc định là **chờ duyệt** (không tin mù quáng).
- Giám thị vẫn có thể "Đặt lại" hoặc "Đánh dấu nhầm" mọi vi phạm. Phiên bị hủy (`voided_at`) không tính vào bộ đếm.
- Các vi phạm liên tiếp cùng loại được gộp thành một nhóm khi hiển thị (`×N`, khoảng thời gian).

## Mức độ

Mỗi vi phạm mang một mức. Mức quyết định điểm rủi ro cộng vào phiên thi (`Risk::weight`), cách hiện trên trang
giám sát và việc có bật cảnh báo thông minh hay không (mức Cao trở lên báo ngay; 3 vi phạm bất kỳ trong 60 s cũng báo).

| Mức | Điểm rủi ro | Ý nghĩa |
|---|---|---|
| Thấp (LOW) | 5 | Dấu hiệu nhỏ, thường vô hại; chỉ để giám thị biết |
| Trung bình (MEDIUM) | 15 | Hành vi đáng chú ý, cần xem lại nếu lặp lại |
| Cao (HIGH) | 30 | Khả năng gian lận rõ; nhiều loại che bài ngay |
| Nghiêm trọng (CRITICAL) | 60 | Gần như chắc chắn gian lận hoặc môi trường thi không hợp lệ |

Cột **Duyệt**: *Tự* là sự việc máy quan sát chắc chắn, được xác nhận ngay; *Chờ* là phát hiện bằng AI hoặc ước lượng, giám
thị phải duyệt. Cột **Che bài**: bài thi bị che tới khi thí sinh khắc phục.

## Thấp

| Loại | Duyệt | Che bài | Cơ chế | Điều kiện |
|---|---|---|---|---|
| `SYSTEM_SHORTCUT` | Tự | | Rust keyboard hook | Alt+Tab, phím Windows, Ctrl+Esc… đã bị chặn (không chặn được thì lên Trung bình) |
| `COPY_ATTEMPT` | Tự | | Client | Cố sao chép / cắt nội dung khi kỳ thi chặn sao chép (đã chặn) |
| `LOOKING_AWAY` | Chờ | | MediaPipe (hướng đầu) | Đầu lệch > 25° ngang / 20° dọc trong 6 s (báo lại sau 45 s) |
| `GAZE_AWAY` | Chờ | | MediaPipe (ánh mắt) | Đầu thẳng nhưng mắt liếc ra ngoài (> 0,45) trong 4 s, ghi hướng liếc (báo lại sau 40 s) |
| `FACE_TOO_FAR` | Chờ | | MediaPipe | Khuôn mặt chiếm < 14% chiều ngang khung trong 8 s (báo lại sau 60 s) |
| `IP_CHANGED` | Tự | | Server (precheck) | Vào lại hoặc gửi yêu cầu từ IP khác; ghi một lần cho mỗi địa chỉ |

## Trung bình

| Loại | Duyệt | Che bài | Cơ chế | Điều kiện |
|---|---|---|---|---|
| `WINDOW_LOST_FOCUS` | Tự | | Rust `monitor://foreground` | Cửa sổ trước mặt không phải app thi; cũng ghi khi thu nhỏ cửa sổ thi |
| `APP_NOT_ALLOWED` | Tự | | như trên | Có danh sách phần mềm được phép và app đang dùng không nằm trong đó |
| `MULTIPLE_KEYBOARDS` | Tự | | Rust thiết bị | Nhiều hơn 1 bàn phím ngoài (theo VID:PID) |
| `DEVICE_CHANGED` | Tự | | Rust thiết bị | Cắm hoặc rút thiết bị trong giờ thi |
| `DEVICE_RESTARTED` | Tự | | Server (precheck) | Vào lại với thời điểm khởi động máy khác trước (lệch > 2 phút) |
| `NO_FACE_DETECTED` | Chờ | | MediaPipe | Không thấy khuôn mặt liên tục 5 s (báo lại sau 30 s) |
| `FACE_NOT_LIVE` | Chờ | | MediaPipe (mỗi khung) | 90 s có đúng 1 mặt, mắt mở mà không chớp lần nào (mặt còn bất động hoàn toàn thì lên Cao). Báo lại sau 180 s |
| `SPEECH_DETECTED` | Chờ | | Client (micro) | Tiếng nói kéo dài ≥ 2,5 s khi kỳ thi bật micro |
| `SPOT_CHECK_FAILED` | Chờ | | Kiểm tra ngẫu nhiên camera phụ | Được yêu cầu nhìn camera điện thoại 10 s nhưng dưới 40% khung hình nhìn vào |
| `PHONE_ORIENTATION_INVALID` | Tự | Có | Cảm biến điện thoại | Camera phụ không đặt ngang / sai góc |
| `PHONE_MOVED` | Tự | Có | Cảm biến điện thoại | Điện thoại bị nhấc khỏi vị trí ~2 s; phải kiểm tra lại góc đặt |
| `MANUAL` | Tự | | Giám thị | Vi phạm giám thị tự ghi; mức do giám thị chọn |

## Cao

| Loại | Duyệt | Che bài | Cơ chế | Điều kiện |
|---|---|---|---|---|
| `SYNTHETIC_INPUT` | Tự | | Rust keyboard hook | Phím do phần mềm giả lập (cờ injected). Bộ gõ tiếng Việt (UniKey, EVKey) được loại trừ: phím giả ngay sau một phím thật (≤ 300 ms) là bộ gõ đang thay dấu |
| `BANNED_APP` | Tự | Có | Rust quét tiến trình mỗi 1,5 s | Tiến trình trong danh sách cấm (OBS, AnyDesk, TeamViewer, Discord…); app tự đóng tiến trình ngay khi thấy |
| `MULTIPLE_MONITORS` | Tự | Có | Rust displays + thiết bị | Nhiều hơn 1 màn hình, kể cả nhân bản hoặc màn ảo |
| `CAPTURE_DEVICE` | Tự | | Rust SetupAPI | Capture card / thiết bị video-in (Elgato, AVerMedia, HDMI capture…) |
| `VIRTUAL_CAMERA` | Tự | Có | Tên camera (client + `Precheck::VIRTUAL_CAMERAS`) | Camera ảo (OBS Virtual Camera, ManyCam, Camo…) |
| `CAMERA_LOST` | Tự | Có | Client, track `ended` | Camera tắt hoặc rút giữa giờ thi |
| `SCREEN_SHARE_STOPPED` | Tự | Có | Client, track `ended` | Dừng chia sẻ màn hình giữa giờ thi |
| `PHONE_DISCONNECTED` | Tự | Có | LiveKit (người xem) | Camera phụ (điện thoại) mất kết nối giữa giờ thi |
| `PHONE_SCREEN_OFF` | Tự | Có | Trang camera điện thoại | Tắt màn hình hoặc rời trang camera trên điện thoại |
| `CAMERA_TAMPERED` | Tự | Có | Client (`examRuntime`) | Đổi ống kính camera phụ, hoặc camera chính khác camera đã kiểm tra ở precheck |
| `MULTIPLE_PEOPLE` | Chờ | | Agent AI (YOLO) + MediaPipe | Agent: ≥ 2 người ở 2/3 khung trên camera chính hoặc camera phụ, che mặt vẫn bị đếm. Máy thí sinh: hơn 1 khuôn mặt liên tục 2 s. Server gộp hai nguồn trong 15 s |
| `FACE_MISMATCH` | Chờ | Có | Supervisor agent + dịch vụ khuôn mặt | Khuôn mặt khác ảnh đăng ký (cosine < 0,35) ở 3 trong 5 khung gần nhất; báo lại sau 120 s. Bài bị che ngay (`ID_LOCK`) và server từ chối lưu đáp án (423) tới khi thí sinh bấm "Xác thực lại" và khớp. Giám thị và người tạo kỳ thi nhận thông báo ngay |
| `BULK_PASTE` | Tự | | Client onPaste / op-log | Dán nhiều hơn `max_paste_chars`; > 100 ký tự lên Nghiêm trọng |

## Nghiêm trọng

| Loại | Duyệt | Che bài | Cơ chế | Điều kiện |
|---|---|---|---|---|
| `PROHIBITED_DEVICE` | Chờ | Có (`AI_LOCK`) | Supervisor agent + dịch vụ vật thể (camera chính và phụ) | Cùng một vật cấm (điện thoại, laptop, sách, điều khiển, TV) ở 2 trong 3 khung gần nhất; báo lại sau 60 s mỗi vật; chưa nhận diện được tai nghe |
| `REMOTE_SESSION` | Tự | Có | `env_check.rs` (mỗi 60 s) | Đang bị điều khiển từ xa (RDP, xrdp, SSH -X) |
| `VIRTUAL_MACHINE` | Tự | Chặn vào thi | `env_check.rs` ở precheck | App chạy trong máy ảo: hãng ảo hoá trong CPUID, chuỗi máy ảo trong BIOS/SMBIOS hoặc driver khách (VBoxGuest.sys, vmhgfs.sys…). Kỳ thi bật `block_vm` (mặc định) thì precheck từ chối; chưa có kiểm tra lại giữa giờ thi nên hiện chưa tạo bản ghi vi phạm |
| `BULK_PASTE` (> 100 ký tự) | Tự | | Server | Xem dòng ở mức Cao |

## Đã khai báo nhưng chưa có cơ chế phát

`TAB_SWITCH`, `DEVTOOLS_OPENED`, `OFFLINE_TOO_LONG`: loại hợp lệ ở server nhưng client hiện không gửi. Mất kết nối quá 5 phút
được xử lý bằng trạng thái vắng thi (`ended_reason = ABSENT`, lệnh `attempts:sweep`), không tạo bản ghi vi phạm.

## Không tạo vi phạm

- Làm mờ nội dung bài thi khi thí sinh không nhìn thẳng (chỉ là phản hồi giao diện; bộ phát hiện `LOOKING_AWAY` chạy riêng).
- Mất kết nối ngắn dưới 10 s.

## Thêm một loại mới

1. Thêm vào `events.go` (`ViolationTypes`), `EventsController::VIOLATION_TYPES` và union `ViolationType` ở `client/src/lib/api.ts`.
2. Phân loại trong `ViolationCatalog` (`AUTO` hay `REVIEW`) và thêm nhãn ở `domain.ts`.
3. Cập nhật bảng trong tài liệu này.

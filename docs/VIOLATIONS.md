# Cơ chế ghi nhận vi phạm

Nguồn sự thật: `server/app/Support/ViolationCatalog.php` (phân loại duyệt), `realtime/internal/events/events.go` và
`EventsController::VIOLATION_TYPES` (danh sách chấp nhận). Nhãn tiếng Việt: `server/resources/js/components/foxy/domain.ts`.

## Quy tắc duyệt

- **Tự xác nhận (`is_reviewed = true` ngay khi tạo)**: sự việc client tự quan sát được, không phụ thuộc xác suất.
- **Chờ giám thị duyệt**: phát hiện dựa trên AI / ước lượng / phán đoán (khuôn mặt, ánh nhìn, vật thể).
- Loại chưa được phân loại mặc định là **chờ duyệt** (không tin mù quáng).
- Giám thị vẫn có thể "Đặt lại" hoặc "Đánh dấu nhầm" mọi vi phạm. Phiên bị hủy (`voided_at`) không tính vào bộ đếm.
- Các vi phạm liên tiếp cùng loại được gộp thành một nhóm khi hiển thị (`×N`, khoảng thời gian).

## Tự xác nhận

| Loại | Mức | Cơ chế | Điều kiện |
|---|---|---|---|
| `WINDOW_LOST_FOCUS` | MEDIUM | Rust `monitor://foreground` | Cửa sổ trước mặt không phải app thi (không có danh sách cho phép); cũng ghi khi thu nhỏ cửa sổ thi |
| `APP_NOT_ALLOWED` | MEDIUM | như trên | Có danh sách phần mềm được phép và app đang dùng không nằm trong đó |
| `SYSTEM_SHORTCUT` | LOW (đã chặn) / MEDIUM | Rust keyboard hook | Alt+Tab, phím Windows, Ctrl+Esc… |
| `SYNTHETIC_INPUT` | HIGH | Rust keyboard hook | Phím do phần mềm giả lập (cờ injected) |
| `BANNED_APP` | HIGH | Rust quét tiến trình mỗi 1,5 s | Tiến trình nằm trong danh sách cấm (OBS, AnyDesk, TeamViewer, Discord…). Trong giờ thi app tự đóng tiến trình ngay khi thấy (ghi lại đóng được hay bị từ chối quyền) |
| `MULTIPLE_MONITORS` | HIGH | Rust displays + thiết bị | Nhiều hơn 1 màn hình, kể cả nhân bản hoặc màn ảo |
| `CAPTURE_DEVICE` | HIGH | Rust SetupAPI | Capture card / thiết bị video-in (Elgato, AVerMedia, HDMI capture…) |
| `MULTIPLE_KEYBOARDS` | MEDIUM | Rust thiết bị | Nhiều hơn 1 bàn phím ngoài (theo VID:PID) |
| `DEVICE_CHANGED` | MEDIUM | Rust thiết bị | Cắm hoặc rút thiết bị trong giờ thi |
| `BULK_PASTE` | HIGH / CRITICAL | Client onPaste | Dán nhiều hơn `max_paste_chars`; > 100 ký tự là CRITICAL (server) |
| `CAMERA_LOST` | HIGH | Client, track `ended` | Camera tắt hoặc rút giữa giờ thi |
| `PHONE_DISCONNECTED` | HIGH | LiveKit (người xem) | Camera phụ (điện thoại) mất kết nối giữa giờ thi |
| `COPY_ATTEMPT` | LOW | Client | Cố sao chép / cắt nội dung (đã chặn) khi kỳ thi chặn sao chép |
| `SPEECH_DETECTED` | MEDIUM | Client (micro) | Tiếng nói kéo dài ≥ 2,5 giây khi kỳ thi bật micro; cần giám thị duyệt |
| `MANUAL` | theo giám thị | Giám thị | Vi phạm giám thị tự ghi trên trang phiên thi |
| `SCREEN_SHARE_STOPPED` | HIGH | Client, track `ended` | Dừng chia sẻ màn hình giữa giờ thi |

## Chờ duyệt (AI / xác suất)

| Loại | Mức | Cơ chế | Điều kiện |
|---|---|---|---|
| `NO_FACE_DETECTED` | MEDIUM | MediaPipe trên máy | Không thấy khuôn mặt liên tục 5 s (báo lại sau 30 s) |
| `MULTIPLE_PEOPLE` | HIGH | Agent AI (YOLO) + MediaPipe | Agent: ≥ 2 người (`person`, cả dáng người) ở 2/3 khung trên camera chính hoặc camera phụ, che mặt vẫn bị đếm; chạy ở mọi bài thi có camera. Máy thí sinh: hơn 1 khuôn mặt liên tục 2 s (báo lại sau 30 s). Server gộp hai nguồn trong 15 s |
| `FACE_NOT_LIVE` | MEDIUM / HIGH | MediaPipe (mỗi khung) | 90 s có đúng 1 mặt, mắt mở mà không chớp lần nào. HIGH khi mặt còn bất động hoàn toàn (nghi ảnh). Báo lại sau 180 s |
| `LOOKING_AWAY` | LOW | MediaPipe (hướng đầu) | Đầu lệch > 25° ngang / 20° dọc trong 6 s (báo lại sau 45 s) |
| `GAZE_AWAY` | LOW | MediaPipe (ánh mắt) | Đầu thẳng nhưng mắt liếc ra ngoài (> 0,45) trong 4 s, ghi hướng liếc (báo lại sau 40 s) |
| `SPOT_CHECK_FAILED` | MEDIUM | Kiểm tra ngẫu nhiên camera phụ | Được yêu cầu nhìn camera điện thoại 10 s nhưng dưới 40% khung hình nhìn vào |
| `FACE_TOO_FAR` | LOW | MediaPipe | Khuôn mặt chiếm < 14% chiều ngang khung trong 8 s (báo lại sau 60 s) |
| `FACE_MISMATCH` | HIGH | Supervisor agent + dịch vụ khuôn mặt (mỗi giây 1 khung hình) | Khuôn mặt khác ảnh sinh trắc đã đăng ký (cosine < 0,35) ở 3 trong 5 khung hình một mặt gần nhất; báo lại sau 120 s. Bài bị che ngay (lệnh `ID_LOCK`), thí sinh bấm "Xác thực lại": khuôn mặt khớp thì mở. Kết quả đối chiếu ở phòng chờ cũng bị xoá, vào lại phải đối chiếu lại |
| `PROHIBITED_DEVICE` | HIGH | Supervisor agent + dịch vụ vật thể (mỗi giây 1 khung hình, camera chính và camera phụ) | Cùng một vật cấm (điện thoại, laptop, sách, điều khiển, TV) ở 2 trong 3 khung hình gần nhất; báo lại sau 60 s mỗi vật; chưa nhận diện được tai nghe |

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

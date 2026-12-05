# Bảng giá FoxyExam

Theo thuyết minh dự án. Đơn vị tính là **lượt thi**: một thí sinh làm một bài thi. Tạo kỳ thi không tốn phí; lượt bị trừ khi thí sinh bắt đầu làm bài (xem SYSTEM_GUIDE mục 16).

Danh mục nằm trong `server/app/Support/PlanCatalog.php`; migration `2026_12_06_000003_plans_priced_per_attempt` và seeder ghi nó vào bảng `plans`. Root admin vẫn sửa được từng gói ở trang Gói dịch vụ; trang `/pricing` và chatbot đọc thẳng từ bảng `plans`.

| Mã | Gói | Giá | Kỳ hạn | Lượt thi | Quy ra / lượt | Hết lượt |
|---|---|---|---|---|---|---|
| FREE | Thí điểm | 0 đ | một lần | 200 | — | dừng |
| CLASS_50 | Theo lớp ≤ 50 SV | 500.000 đ | một lần | 50 | 10.000 đ | dừng |
| CLASS_100 | Theo lớp ≤ 100 SV | 900.000 đ | một lần | 100 | 9.000 đ | dừng |
| CLASS_300 | Theo lớp ≤ 300 SV | 2.400.000 đ | một lần | 300 | 8.000 đ | dừng |
| SEM_S | Học kỳ S | 18.000.000 đ | 6 tháng | 2.000 | 9.000 đ | vượt gói 9.000 đ / lượt |
| SEM_M | Học kỳ M | 42.500.000 đ | 6 tháng | 5.000 | 8.500 đ | vượt gói 9.000 đ / lượt |
| SEM_L | Học kỳ L | 80.000.000 đ | 6 tháng | 10.000 | 8.000 đ | vượt gói 9.000 đ / lượt |
| ONPREM | Tại chỗ | 70.000.000 đ / năm + 30.000.000 đ triển khai | 12 tháng | không giới hạn | — | — |

Tiện ích bổ sung (lưu clip bằng chứng 24 tháng, plugin Moodle): 3.000.000 đ / gói / năm, chưa có trong bảng `plans` (báo giá tay, lập hoá đơn ở trang Gói dịch vụ).

## Vượt gói

Gói có `overage_price` (các gói học kỳ) không chặn thí sinh khi hết lượt: mỗi lượt thêm tăng `organization_credits.exam_overage` và ghi một dòng `overage` (delta 0) vào sổ. Cuối chu kỳ, nền tảng lập hoá đơn `exam_overage × overage_price`; số này về 0 khi sang chu kỳ mới. Gói khác trả lỗi `NO_ATTEMPTS_LEFT` cho lượt mới; lượt đang làm không bị ảnh hưởng.

## Chuyển từ gói cũ

Migration đổi `PRO` → `CLASS_50` và `ENTERPRISE` → `SEM_S` (giữ nguyên subscription đang trỏ tới), cập nhật mọi gói theo danh mục, và ngừng bán dòng PRO/ENTERPRISE nào còn sót.

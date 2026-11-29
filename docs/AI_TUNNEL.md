# Chạy dịch vụ AI trên máy Windows có GPU, mở ra ngoài bằng Cloudflare Tunnel

Máy chủ chính (Coolify) gọi tới AI qua tunnel. AI agent tự kết nối ra LiveKit, core và record của máy chủ, nên các kết nối đó không cần tunnel.

```
Máy chủ (Coolify)                                  Máy này (Docker + GPU)
 core ──https──▶ ai-face.<domain>   ──tunnel──▶  face-service   :8090
 core ──https──▶ ai-object.<domain> ──tunnel──▶  object-service :8091
 core ──https──▶ ai-agent.<domain>  ──tunnel──▶  supervisor-agent :8099 (/health)
 LiveKit ◀──WebRTC (đi ra từ máy này)──  supervisor-agent ──https──▶ core /api/internal, gateway /rt/record/internal/v1/evidence
```

Không đưa LiveKit qua Cloudflare Tunnel: video WebRTC cần UDP, tunnel chỉ chuyển HTTP/TCP.

## 1. Docker và GPU

1. Mở **Docker Desktop**, dùng WSL 2 backend (Settings → General). Trên Windows, driver NVIDIA đã cho CUDA vào WSL 2, không cần cài `nvidia-container-toolkit`.
2. Kiểm tra GPU trong container:
   ```powershell
   docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
   ```
   Phải thấy `GeForce GTX 1650`.
3. Cho máy chạy liên tục:
   - Docker Desktop: bật "Start Docker Desktop when you sign in".
   - Power Options: Sleep = Never khi cắm sạc.
   - Máy ngủ thì AI tắt; kỳ thi cần AI sẽ không cho thí sinh vào (trừ khi `AI_ENFORCE=false`).

## 2. Cấu hình `ai/.env`

```powershell
cd D:\code\project-foxy\ai
copy .env.example .env
```

Điền các biến:

| Biến | Lấy ở đâu |
|---|---|
| `AI_TOKEN` | Tự tạo: `openssl rand -hex 32` hoặc PowerShell `-join ((1..32) \| % { '{0:x2}' -f (Get-Random -Max 256) })`. **Bắt buộc**: để trống thì ai cũng gọi được API khuôn mặt |
| `LIVEKIT_URL` | `wss://` + domain LiveKit trên Coolify (biến `SERVICE_FQDN_LIVEKIT`) |
| `LIVEKIT_API_KEY` | `foxy` |
| `LIVEKIT_API_SECRET` | Biến secret LiveKit của stack trên Coolify |
| `CORE_URL` | `https://foxyexam.konnn04.dev` |
| `RECORD_URL` | `https://foxyexam.konnn04.dev/rt/record` |
| `RT_INTERNAL_SECRET` | Biến `RT_INTERNAL_SECRET` của stack (Coolify: `SERVICE_PASSWORD_64_RTINTERNAL`) |

## 3. Chạy dịch vụ AI

```powershell
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --build
```

- Lần đầu build lâu (image GPU nặng vài GB) và tải model khi có request đầu tiên.
- Kiểm tra:
  ```powershell
  curl http://localhost:8090/health   # "device":"cuda"
  curl http://localhost:8091/health   # "device":"cuda"
  curl http://localhost:8099/health
  docker compose logs -f supervisor-agent
  ```

## 4. Cloudflare Tunnel (quản lý trên dashboard)

Cần domain đang dùng DNS của Cloudflare (ví dụ `konnn04.dev`).

1. Mở **Cloudflare Zero Trust → Networks → Tunnels → Create a tunnel**, chọn **Cloudflared**, đặt tên `foxy-ai`.
2. Trang tiếp theo có lệnh cài kèm token. Mở **PowerShell (Run as Administrator)** và chạy:
   ```powershell
   cloudflared.exe service install <TOKEN>
   ```
   Lệnh này cài thành Windows service, tự chạy khi bật máy. Dashboard sẽ báo tunnel **HEALTHY**.
3. Thêm **Public Hostnames** (Type = HTTP):

   | Hostname | Service |
   |---|---|
   | `ai-face.konnn04.dev` | `localhost:8090` |
   | `ai-object.konnn04.dev` | `localhost:8091` |
   | `ai-agent.konnn04.dev` | `localhost:8099` |

4. Kiểm tra từ máy khác: `curl https://ai-face.konnn04.dev/health`.

Không bật Cloudflare Access cho 3 hostname này: core gọi giữa hai máy chủ nên không đăng nhập Access được. Bảo vệ bằng `AI_TOKEN`.

## 5. Nối máy chủ chính với AI

1. Coolify, stack FoxyExam, biến môi trường của `app`:
   - `AI_TOKEN` = giống hệt giá trị ở `ai/.env`.
   - `AI_ENFORCE=true`.
2. Deploy lại stack (cần bản có route upload minh chứng mới của gateway).
3. Đăng nhập Root Admin → **Tình trạng hệ thống → Địa chỉ các dịch vụ**:
   - Khuôn mặt: `https://ai-face.konnn04.dev`
   - Vật thể: `https://ai-object.konnn04.dev`
   - Agent: `https://ai-agent.konnn04.dev`
4. Trang **Tình trạng hệ thống** phải báo 3 dịch vụ AI xanh.
5. Tạo kỳ thi bật "Xác thực sinh viên (AI)" và "Giám sát vật cấm (AI)", vào thi bằng FoxyClient, đưa điện thoại hoặc sách vào khung hình. Trong vài giây phải có vi phạm `PROHIBITED_DEVICE` kèm ảnh.

## Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| `"device": "cpu"` | Đã chạy kèm `-f docker-compose.gpu.yml` chưa; lệnh `nvidia-smi` ở bước 1 có chạy không |
| Tình trạng hệ thống báo AI đỏ | `curl https://ai-face.../health` từ ngoài; tunnel có HEALTHY không; `AI_TOKEN` hai bên có khớp không |
| Agent không thấy phòng thi | `docker compose logs supervisor-agent`: sai `LIVEKIT_URL` hoặc secret; mạng có chặn UDP đi ra không (WebRTC) |
| Có vi phạm AI nhưng không có ảnh | Gateway trên máy chủ chưa có route `/rt/record/internal/v1/evidence` (cần deploy lại); `RECORD_URL` sai |
| Vi phạm AI không xuất hiện | `RT_INTERNAL_SECRET` khác máy chủ (core trả 401); đồng hồ máy này lệch quá 5 phút |

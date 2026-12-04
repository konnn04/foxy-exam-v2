# Phát hành FoxyExam Client (Tauri) và cập nhật tự động

Workflow: `.github/workflows/release-client.yml`. Script đánh số: `client/scripts/release-version.mjs`.

## 1. Khi nào có bản phát hành

| Sự kiện | Kết quả |
|---|---|
| Push / merge vào `main` có thay đổi trong `client/**` | Bản **patch** mới (vd `0.1.2` → `0.1.3`) |
| Actions → *Release FoxyExam Client* → *Run workflow*, chọn `patch` / `minor` / `major` | Bản theo mức đã chọn |
| Push vào `dev`, PR, thay đổi chỉ ở `server/`, `docs/`… | Không phát hành |

Các job phát hành chạy lần lượt (concurrency `release-client`), nên hai lần push liền nhau không bao giờ lấy trùng số.

## 2. Số phiên bản được tính thế nào

Nguồn sự thật là **tag git `client-vX.Y.Z`**, không phải file trong repo. Workflow không commit ngược lại vào `main` (không có vòng lặp CI, không đụng branch protection).

1. Lấy tag lớn nhất dạng chính xác `client-vX.Y.Z` (so sánh semver, `0.1.10 > 0.1.9`). Tag cũ dạng `client-v0.1.1-<sha>` bị bỏ qua.
2. Tăng theo mức (`patch` mặc định; `minor`/`major` khi chạy tay).
3. Nếu `client/package.json` có version **lớn hơn** kết quả trên (một người đã bump tay), dùng version của `package.json`.
4. Nếu commit đang build đã có tag `client-vX.Y.Z` (chạy lại job), dùng lại đúng số đó.
5. Ghi số vào `client/package.json`, `client/src-tauri/tauri.conf.json` (kèm `bundle.createUpdaterArtifacts: true`) và `client/src-tauri/Cargo.toml` **trong job**, rồi mới `tauri build`. Version này cũng được Vite nhúng vào app làm header `X-Foxy-Client`.

Thử trên máy (không ghi file): `cd client && node scripts/release-version.mjs --dry-run` (hoặc `minor --dry-run`). Test logic: `node scripts/release-version.test.mjs`.

Vì vậy version trong repo có thể đứng yên ở `0.1.1` trong khi bản phát hành đã là `0.1.7`: điều đó bình thường. Chỉ cần sửa tay khi muốn nhảy số, xem mục 5.

## 3. Các bước của job

1. Dừng ngay nếu thiếu secret `TAURI_SIGNING_PRIVATE_KEY` (một bản không có `latest.json` sẽ không bao giờ tới được máy đã cài).
2. Tính version, ghi vào 3 file.
3. Soạn ghi chú phát hành tiếng Việt: link tải `.exe`/`.msi` và danh sách commit trong `client/` kể từ tag trước.
4. `tauri-apps/tauri-action` build NSIS `.exe` + `.msi`, ký updater (`.exe.sig`, `.msi.sig`), tạo **draft** release `FoxyExam Client vX.Y.Z` với tag `client-vX.Y.Z` và tải lên `latest.json` (`updaterJsonPreferNsis: true`: máy cài bằng `.exe` cập nhật bằng `.exe`).
5. Kiểm tra release có đủ `latest.json`, `.exe`, `.exe.sig`, `.msi`, `.msi.sig`, `latest.json` đúng version và có chữ ký cho `windows-x86_64`. Đạt thì mới publish và đánh dấu **Latest**. Tag git được tạo lúc publish.

Nhờ publish sau cùng, đường dẫn `releases/latest/download/latest.json` (cấu hình trong `tauri.conf.json` → `plugins.updater.endpoints`) không bao giờ trỏ vào một bản thiếu file.

## 4. Secrets cần thêm trên GitHub

Repo → Settings → Secrets and variables → Actions.

| Tên | Bắt buộc | Nội dung |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Có | Toàn bộ nội dung file khoá bí mật (`foxyexam-updater.key`) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Có nếu khoá có mật khẩu | Mật khẩu của khoá (để trống nếu tạo khoá không mật khẩu) |
| `VITE_API_BASE_URL` (Variable hoặc Secret) | Không | URL API nhúng vào app, mặc định `https://foxyexam.konnn04.dev/api/v1` |
| `GITHUB_TOKEN` | Tự có | Workflow đã khai báo `permissions: contents: write` |

### Tạo cặp khoá (chỉ làm một lần)

```bash
cd client
pnpm tauri signer generate -w src-tauri/foxyexam-updater.key
```

- Lệnh in ra **public key** và ghi private key vào `src-tauri/foxyexam-updater.key` (file đã nằm trong `.gitignore`, không bao giờ commit).
- Dán public key vào `client/src-tauri/tauri.conf.json` → `plugins.updater.pubkey`, commit.
- Dán nội dung file `.key` vào secret `TAURI_SIGNING_PRIVATE_KEY`, mật khẩu vào `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- Giữ bản sao khoá ở nơi an toàn. **Mất khoá hoặc đổi khoá** = các máy đã cài sẽ từ chối mọi bản cập nhật sau đó (chữ ký không khớp public key cũ); khi đó thí sinh phải tải và cài lại bằng tay từ trang tải về.

Hiện `tauri.conf.json` đã có một public key. Nếu private key tương ứng là `foxyexam-updater.key` trên máy người phát triển thì chỉ cần đưa nó lên secret, không tạo khoá mới.

## 5. Ép bản minor/major hoặc một số cụ thể

- **Minor/major:** Actions → *Release FoxyExam Client* → *Run workflow* → chọn nhánh `main`, `bump = minor` (hoặc `major`).
- **Một số cụ thể** (vd `1.0.0`): `cd client && pnpm bump 1.0.0` (ghi 3 file), commit, merge vào `main`. CI thấy `package.json` lớn hơn tag mới nhất nên dùng đúng số đó; các lần sau lại tự tăng patch từ `1.0.0`.
- `pnpm bump:minor` / `pnpm bump:major` cũng được, nhưng tăng từ số trong `package.json` (có thể thấp hơn tag thật). Cách *Run workflow* luôn đúng hơn.

## 6. Build trên máy

`pnpm tauri build` trên máy không tạo file `.sig` (cờ `createUpdaterArtifacts` chỉ bật trong CI), nên không cần private key. Muốn thử đúng như CI:

```bash
export TAURI_SIGNING_PRIVATE_KEY="$(cat src-tauri/foxyexam-updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="..."
pnpm tauri build --config '{"bundle":{"createUpdaterArtifacts":true}}'
```

## 7. Kiểm tra cập nhật tự động sau khi phát hành

1. Mở `https://github.com/konnn04/foxy-exam-v2/releases/latest/download/latest.json`: `version` phải là bản vừa phát hành, `platforms.windows-x86_64.signature` không rỗng, `url` trỏ tới `..._x64-setup.exe`.
2. Trên một máy đã cài bản cũ: mở app → cửa sổ cập nhật hiện "Có bản mới X.Y.Z" → tải, cài, khởi động lại. Hoặc chuột phải icon khay → *Kiểm tra cập nhật*.
3. Cửa sổ cập nhật hiển thị "Phiên bản X.Y.Z" sau khi khởi động lại.
4. Trang tải về trên web (`ClientReleaseService`, cache 10 phút) hiển thị bản mới.

Lỗi thường gặp:

| Triệu chứng | Nguyên nhân |
|---|---|
| App luôn báo "đã mới nhất" | `latest.json` không có hoặc version không lớn hơn bản đang cài. Các release `client-v0.1.0` → `client-v0.1.1-ca9c1a4` chưa từng có `latest.json`/`.sig` (thiếu `createUpdaterArtifacts`), và tất cả đều là `0.1.1`. Bản `0.1.2` là bản đầu tiên các máy đã cài nhận được, với điều kiện secret là private key khớp `pubkey` đã nhúng. |
| "signature verification failed" | Release được ký bằng khoá khác với `pubkey` nhúng trong bản đang cài |
| Job dừng ở bước kiểm tra | Thiếu `.sig`/`latest.json`: xem log `tauri-action`, thường do sai mật khẩu khoá |

## 8. Trang tải về trên web

`server/app/Services/ClientReleaseService.php` đọc 50 release mới nhất từ GitHub API, bỏ draft/prerelease, chọn bản có version semver lớn nhất trong các tag `client-vX.Y.Z` và tag cũ `client-vX.Y.Z-<sha>` (bằng số thì lấy bản publish sau). Release không phải của client (tag khác) bị bỏ qua. Test: `server/tests/Feature/ClientReleaseServiceTest.php`.

Lưu ý: nếu sau này repo phát hành thêm thứ khác (vd server) qua GitHub Releases, hãy tạo các release đó với `make_latest=false`, nếu không `releases/latest/download/latest.json` sẽ trỏ sai và updater ngừng hoạt động.

## 9. (Tuỳ chọn) Ký Authenticode cho Windows

Ký minisign ở trên chỉ bảo vệ kênh cập nhật. Windows SmartScreen vẫn cảnh báo "Unknown publisher" khi tải bộ cài lần đầu cho tới khi bộ cài được ký Authenticode bằng chứng chỉ code signing (OV/EV, hoặc Azure Trusted Signing).

Cách làm với chứng chỉ `.pfx`:

1. Secrets: `WINDOWS_CERTIFICATE` (file `.pfx` mã hoá base64: `base64 -w0 cert.pfx`), `WINDOWS_CERTIFICATE_PASSWORD`.
2. Thêm bước trước `tauri-action` để nhập chứng chỉ vào kho của runner:

   ```yaml
   - name: Import the code signing certificate
     shell: pwsh
     env:
       WINDOWS_CERTIFICATE: ${{ secrets.WINDOWS_CERTIFICATE }}
       WINDOWS_CERTIFICATE_PASSWORD: ${{ secrets.WINDOWS_CERTIFICATE_PASSWORD }}
     run: |
       $bytes = [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE)
       [IO.File]::WriteAllBytes("cert.pfx", $bytes)
       $pw = ConvertTo-SecureString $env:WINDOWS_CERTIFICATE_PASSWORD -AsPlainText -Force
       Import-PfxCertificate -FilePath cert.pfx -CertStoreLocation Cert:\CurrentUser\My -Password $pw
       Remove-Item cert.pfx
   ```

3. Trong `tauri.conf.json` → `bundle.windows`: `"certificateThumbprint": "<thumbprint>"`, `"digestAlgorithm": "sha256"`, `"timestampUrl": "http://timestamp.digicert.com"`. Tauri tự ký `.exe`, `.msi` và file trong bộ cài khi build.
4. Với EV/HSM hoặc Azure Trusted Signing (không xuất được `.pfx`), dùng `bundle.windows.signCommand` để gọi công cụ ký của nhà cung cấp.

Chưa bật vì cần mua chứng chỉ; không ảnh hưởng tới cập nhật tự động.

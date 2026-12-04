# Antigravity Suite (`agy-suite`)

Bộ công cụ đồng hành gọn nhẹ viết bằng **Rust** (và module **Gateway** độc lập bằng Node.js) dành cho Antigravity trên Windows, gồm 3 phần chính:

1. **Custom Theme Engine (`src/`, `engine/core.js`, `themes/`):**
   - Daemon Rust chạy ngầm qua Electron CDP, tốn rất ít RAM (~1 MB) và giữ nguyên quy tắc Zero Live Blur.
   - Kèm sẵn **8 preset**: `Moonlit Aurora Shore` *(mặc định)*, `Matrix Digital Rain`, `WLOP Cosmic`, `Midnight Obsidian`, `Cyber Neon Pulse`, `Ember Crimson`, `Kyoto Matcha Light`, `Sunlit Cove Light`.
   - Có chế độ Watch Mode tự build lại `dist/theme_payload.js` và hot-reload khi sửa `themes/themes.json`.
2. **PowerTools & Sidebar Quota Widget (`engine/powertools.js`, `src/quota.rs`):**
   - Phát triển dựa trên repo gốc [**WhiteBr1ck/agy-powertools**](https://github.com/WhiteBr1ck/agy-powertools).
   - Bổ sung thống kê ngay tại ô nhập liệu (Composer Stats), giao diện gọn (Compact Layout), tự thu gọn output tool dài (Tool Auto-Collapse), Branch & Edit, Dashboard overlay, và **Sidebar Quota Widget** hiển thị `% quota` còn lại (`5h` & `Weekly`) kèm bộ đếm ngược thời gian reset.
3. **Local GPT Gateway (`gateway/`):**
   - Nằm trong thư mục `gateway/` (Node.js v24 ESM, không cần `npm install`), đi kèm file chạy độc lập **`agy-gpt.bat`**.

---

## Hướng dẫn sử dụng 2 file `.bat` (độc lập nhau)

Ở thư mục gốc `antigravity-suite`, có **2 file `.bat` tách biệt** để anh dùng độc lập tùy nhu cầu:

### 1. [`agy-suite.bat`](agy-suite.bat) — Cài & quản lý Theme + PowerTools + Quota Widget

Double-click vào **`agy-suite.bat`** (lần đầu sẽ tự chạy `cargo build --release` nếu chưa có binary):

- **`[1]` Cài đặt & Chạy ngầm tự động:** Build payload, gắn `--remote-debugging-port=0` vào shortcut Antigravity, đăng ký **Windows Task Scheduler (`AntigravitySuite`)** để daemon tự chạy ngầm.
- **`[2]` Build lại theme:** Chạy sau khi anh chỉnh sửa `themes/themes.json` hoặc thêm ảnh nền mới.
- **`[3]` Kiểm tra trạng thái & RAM thực tế (`status`).**
- **`[4]` Kiểm tra live trên Antigravity (`verify`).**
- **`[5]` Xem danh sách preset (`themes`).**
- **`[6]` Chạy ngầm + tự build khi sửa `themes.json` (`watch`).**
- **`[7]` Tạm dừng daemon (`stop`).**
- **`[8]` Gỡ cài đặt & khôi phục giao diện mặc định (`uninstall`).**
- **`[9]` Biên dịch lại binary Rust (`cargo build --release`).**

Có thể gọi thẳng qua dòng lệnh:

```powershell
.\agy-suite.bat install
.\agy-suite.bat status
.\agy-suite.bat verify
.\agy-suite.bat uninstall
```

---

### 2. [`agy-gpt.bat`](agy-gpt.bat) — Cài & quản lý riêng phần Gateway (`gateway/`)

Double-click vào **`agy-gpt.bat`** (yêu cầu đã cài Node.js 24+, quản lý toàn bộ mã nguồn trong `gateway/`):

- **`[1]` Cài đặt & Chạy ngầm tự động:** Tự nhận diện Antigravity Desktop App / Antigravity IDE trên máy để cấu hình, thêm Startup chạy ngầm gateway trên `127.0.0.1:24181`, tạo shortcut Desktop `Antigravity (GPT-6.2)`, và thêm đoạn dọn biến môi trường vào PowerShell `$PROFILE`.
- **`[2]` Kiểm tra trạng thái (`detect` + `status`).**
- **`[3]` Test gọi tool trực tiếp (`test-tools`).**
- **`[4]` Mở Antigravity Desktop App qua Gateway (`gateway\windows\launch-antigravity.cmd`).**
- **`[5]` Tạm dừng Gateway (`stop`).**
- **`[6]` Gỡ cài đặt Gateway & khôi phục cấu hình cũ (`uninstall`).**

Có thể gọi thẳng qua dòng lệnh:

```powershell
.\agy-gpt.bat detect
.\agy-gpt.bat status
.\agy-gpt.bat install
.\agy-gpt.bat uninstall
```

> **Lưu ý khi dùng cả 2:** Nếu bạn vừa cài `agy-suite.bat` (Theme/PowerTools) vừa mở Desktop App qua `agy-gpt.bat`, launcher của gateway đã gắn sẵn cờ `--remote-debugging-port=0` nên custom theme và PowerTools vẫn hoạt động bình thường. Sau khi cài hoặc nâng cấp từ bản `agy-theme` cũ, hãy thoát hẳn Antigravity từ System Tray rồi mở lại.

---

## Ghi công (Credits)

- **Rust Theme Engine:** [chinhzz108/antigravity-custom-theme-rust](https://github.com/chinhzz108/antigravity-custom-theme-rust) (viết lại từ [giakiet22102006/antigravity-custom-theme-skill](https://github.com/giakiet22102006/antigravity-custom-theme-skill))
- **PowerTools:** [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)

Giấy phép: [MIT](LICENSE)

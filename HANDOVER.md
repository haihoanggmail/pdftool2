# HACHIHI PDF Tool — Tài liệu bàn giao (bản v10.3 — pdf.js 6 + kiểm thử trình duyệt thật)

Ngày kiểm toán: 11/11/2026 · Nền: `pdftool2-main-v10.zip` · Phạm vi: toàn bộ thay đổi của v10 + các bản sửa từ các phiên làm việc trước.

> **Tóm tắt một dòng:** ứng dụng chạy hoàn toàn trên trình duyệt (Vite, không có máy chủ xử lý PDF). Bản này sửa lỗi "lưu PDF ra file cũ", làm OCR giấy tờ nền vân đọc tốt hơn, và vá **3 lỗi mới phát hiện** trong tính năng "gỡ chữ/ảnh gốc" của v10 (mất ảnh ở trang khác, chữ gốc còn sót trong file, vùng gỡ rộng hơn ô che).

---

## 1. Tổng quan kiến trúc

| Thành phần | Vai trò |
|---|---|
| `index.html` | Giao diện, nạp lần lượt các script `public/legacy/*.js` (thứ tự quan trọng). |
| `src/main.js` | Điểm vào Vite: nạp `sign`, `form`, `redact`, `editorWordRibbon`, `auth`, `stripOriginals` và các file CSS. |
| `src/features/*.js` | Module ES: ribbon kiểu Word, chữ ký, điền biểu mẫu, che thông tin (redact), đăng nhập, **gỡ chữ/ảnh gốc**. |
| `public/legacy/*.js` | Phần lõi viết dạng script thường: `10-core.js` (trình sửa PDF, xuất PDF), `20-a`…`60-e` (các công cụ: gộp, tách, nén, OCR, PDF→Word/Excel…), `95-multipage`, `96-editor-sig`, `97-viewer`, `9x-i18n`. |
| `public/vendor`, `public/lib` | Thư viện đã sao chép sẵn: pdf-lib, pdf.js, tesseract.js, exceljs, jszip, fontkit; `lib/` có fflate và bộ mã hóa JPEG (mozjpeg/jsquash) cho nén. |
| `public/sw.js` | Service worker (PWA/offline). Mã phiên bản `__BUILD__` **tự đổi mỗi lần `npm run build`**; không sửa tay. |
| `api/`, `apps-script/` | Thống kê lượt dùng (tùy chọn, qua Vercel + Apps Script). Không liên quan xử lý PDF. |

Dữ liệu PDF của người dùng **không rời trình duyệt**. OCR tải mô hình ngôn ngữ từ CDN lần đầu (cần mạng lần đầu).

## 2. Chạy, build, triển khai

```bash
npm install        # postinstall: scripts/copy-vendor.mjs chép thư viện vào public/vendor
npm run dev        # http://localhost:3000
npm run build      # copy-vendor + vite build  -> dist/
npm test           # pdf-suite + toàn bộ test:ui
```

- Sau mỗi lần sửa `public/legacy/*.js` hoặc `src/**`: **build và triển khai lại**. Người dùng cũ sẽ nhận bản mới nhờ `sw.js` tự đổi phiên bản (các file `legacy/*.js` được tải theo kiểu ưu tiên mạng).
- Nếu người dùng báo "vẫn như cũ" sau khi triển khai: Ctrl+Shift+R hoặc xóa dữ liệu trang một lần.
- Vercel/Render/GitHub Pages: xem `README.md` (giữ nguyên).

## 3. Những gì đã sửa / cải tiến

### 3.1 Từ các phiên trước (đã có trong gói)

| # | Vấn đề | Nguyên nhân gốc | Cách sửa | File |
|---|---|---|---|---|
| 1 | Sửa chữ xong bấm **Lưu** ra file như cũ | Khi đang gõ dở rồi bấm nút Lưu trên ribbon, ô nhập bị coi là "đang ở thanh công cụ" nên **không được chốt** vào danh sách sửa; hàm xuất đọc danh sách cũ | Thêm `commitPendingTextEdits()`; cả hai trình sửa chữ gán `input._commit`; `editorExportPDF` gọi chốt trước khi dựng PDF | `10-core.js` |
| 2 | Một hình vẽ lỗi làm hỏng cả lần xuất | Vòng lặp vẽ hình không có `try/catch` từng hình | Bọc từng hình, lỗi tính vào số mục lỗi | `10-core.js` |
| 3 | Nút xuất mất biểu tượng/nhãn sau khi lưu | Gán lại `textContent` thành chữ trơn | Lưu `innerHTML` gốc và khôi phục | `10-core.js` |
| 4 | OCR 300 DPI trên giấy tờ nền vân đọc rất kém | Chế độ phân tích bố cục tự động (PSM 3) bị rối bởi nền hoa văn + đường chấm | Lượt 2 bằng PSM 11 khi lượt 1 đọc < 150 từ tin cậy; chỉ nhận khi tốt hơn ≥1,3 lần và +10 từ | `50-d.js` |

### 3.2 Phát hiện và sửa trong đợt kiểm toán v10 này

| # | Mức | Lỗi | Nguyên nhân | Cách sửa |
|---|---|---|---|---|
| A | **Cao** — mất dữ liệu | Xóa/di chuyển ảnh ở trang 1 làm **trang 2 mất ảnh** | `stripOriginals` xóa tên ảnh trực tiếp khỏi từ điển `XObject`; từ điển này thường **dùng chung** giữa nhiều trang (kế thừa từ nút `Pages` hoặc cùng một đối tượng gián tiếp) | Sao chép-rồi-sửa: mỗi trang chỉ sửa trên **bản sao riêng** của `Resources`/`XObject` |
| B | **Cao** — mục đích tính năng | Sau khi "gỡ chữ gốc", **chữ gốc vẫn nằm trong file** | Content stream cũ chỉ bị bỏ tham chiếu; `pdf-lib` vẫn ghi mọi đối tượng trong bộ nhớ khi lưu. Chỉ dọn khi có ảnh bị gỡ | Luôn gọi `pruneUnreferenced` khi có trang bị đổi |
| C | Thấp | Vùng gỡ chữ rộng hơn ô trắng che (lệch 1 pt bên trái, ~0,07×cỡ chữ phía dưới) → có thể gỡ chữ mà mắt không thấy bị che | Hằng số khác với `drawRectangle` | Vùng gỡ lấy đúng công thức của ô che (nằm gọn bên trong) |

Kiểm tra bổ sung không phát hiện lỗi:
- Các file v10 xóa (`70-f.js`, `Code.gs`, `copy-vendor.mjs` ở thư mục gốc, `download/`, `env.example`, bản sao `fflate`/`mozjpeg` trong `vendor/`) đều là **bản trùng** — đường dẫn đang dùng thật (`lib/…`, `scripts/copy-vendor.mjs`, `apps-script/Code.gs`) vẫn còn đủ.
- Nút "chọn vùng" cũ không còn trong ribbon nên việc bỏ nhánh xử lý riêng là an toàn.
- Đoạn Python mới (dựng lưới bảng từ đường kẻ) chỉ dùng `bbox`, `row_count`, `col_count`, `cells` — `_GridTable` có đủ; đã chạy thử bằng dữ liệu giả.
- Nén PDF giữ lớp chữ tìm kiếm bằng chế độ chữ ẩn (Tr 3) thay vì `opacity: 0` — đúng chuẩn hơn.

## 4. Tính năng "gỡ chữ/ảnh gốc" (`src/features/stripOriginals.js`)

**Mục đích:** khi sửa/xóa chữ hoặc di chuyển ảnh ở tab Chỉnh sửa PDF, loại bỏ hẳn chữ/ảnh gốc khỏi nội dung trang thay vì chỉ phủ ô trắng (trước đây chữ gốc vẫn copy/tìm kiếm được).

**Cách làm:** đọc content stream của trang, theo dõi ma trận (`cm`, `Tm`, `Td`…) để biết điểm bắt đầu của từng lệnh `Tj/TJ/'/"` và `Do`; lệnh nằm trong vùng cần bỏ thì thay bằng lệnh rỗng; ghi stream mới; dọn đối tượng mồ côi. **Ô trắng che vẫn được vẽ** như cũ → nếu việc gỡ không áp dụng được thì kết quả nhìn thấy vẫn đúng.

**Giới hạn đã biết (cố ý, an toàn — lúc này chỉ còn ô trắng che):**
- Chữ nằm trong **Form XObject** chưa xử lý.
- Content stream có nhiều lớp mã hóa hoặc có `DecodeParms` (predictor) → giữ nguyên.
- Ảnh chỉ bị gỡ khi khung ảnh trùng vùng cần bỏ ≥ 80% (IoU).
- Chiều rộng chữ khi chỉ có một lệnh `Tj` liên tiếp được ước lượng (0,5×cỡ chữ/ký tự); chỉ ảnh hưởng khi không có lệnh dịch chuyển giữa các chuỗi.
- Dọn đối tượng mồ côi cũng làm mất **lịch sử cập nhật tăng dần** của file (có lợi cho bảo mật, nhưng khác file gốc về cấu trúc).

## 5. OCR — ghi chú đo đạc

Đo trên một bằng tốt nghiệp quét 3507×2481 (300 dpi), nền vân, bằng Tesseract dòng lệnh (tiếng Anh, chấm theo 41 từ khóa không dấu và mã số):

| DPI | PSM 3 (mặc định) | PSM 11 |
|---|---|---|
| 300 | 18/41 | 38/41 |
| 200 | 25/41 | 38/41 |
| 150 | 37/41 | 39/41 |

Đổi kênh màu, CLAHE hay nhị phân hóa **không** cải thiện (còn kém hơn) trên mẫu này. Chỉ số "số từ tin cậy ≥ 70" bám sát độ đúng thật nên được dùng làm tiêu chí thử lại. **Chưa kiểm chứng:** dấu tiếng Việt (môi trường đo không có mô hình `vie`) và chế độ mặc định thật của Tesseract.js 7 (mã worker tải từ CDN) — vì vậy lượt 1 được đặt PSM 3 tường minh.

## 6. Kiểm thử

Chạy tất cả: `npm test`. Chạy lẻ: `node tests/<tên>.test.cjs` hoặc `.mjs`.

| Test | Nội dung | Ghi chú |
|---|---|---|
| `utils`, `lazy`, `i18n`, `sw`, `worker`, `docx-fonts`, `region-selection` | Có sẵn từ trước | Đạt |
| `commit-pending` | Chốt chữ đang gõ trước khi lưu; nối dây trong `editorExportPDF` | Mới, 7 kiểm thử |
| `ocr-fallback` | Quy tắc thử lại PSM 11, số liệu từ mẫu bằng | Mới, 11 kiểm thử |
| `strip-originals` | Bộ tách token, gỡ chữ/ảnh, dọn mồ côi | Có từ v10 |
| `strip-shared-resources` | Ảnh trang khác không bị mất khi dùng chung tài nguyên (gián tiếp, kế thừa, riêng) | **Mới** — thất bại trên mã cũ, đạt trên mã mới |
| `strip-no-leak` | Chữ gốc không còn trong file; trang khác, tiêu đề, chú thích còn nguyên | **Mới** |
| `w2x-grid` (+ `.py`) | Logic dựng lưới bảng PDF→Excel bằng dữ liệu giả | **Mới**; tự bỏ qua nếu không có `python3` |
| `pdf-suite` | Bộ kiểm thử tổng hợp | Đạt |
| `region-behavior`, `edit-fidelity` | Cần `jsdom` | **Chưa chạy được trong đợt kiểm toán** (không có mạng để cài). Chạy `npm install && npm test` để xác nhận |

Ghi chú môi trường kiểm toán: `pdf-lib`, `jszip`, `pdf.js` được dựng tạm từ bản `public/vendor` để chạy test; không nằm trong gói bàn giao.

## 7. Chưa kiểm chứng — cần làm trước khi phát hành

Mọi bản sửa đã qua kiểm tra cú pháp và test tự động, nhưng **chưa chạy trên trình duyệt thật**. Danh sách thử tay (≈15 phút):

1. Tab Chỉnh sửa: gõ chữ mới vào một dòng, **không bấm ra ngoài**, bấm Lưu/Ctrl+S → mở file xuất: chữ mới có mặt.
2. Với file đó: bôi đen/ Ctrl+F tìm **chữ cũ** → không tìm thấy; chữ giữ lại vẫn copy được.
3. File nhiều trang có ảnh lặp lại (ví dụ logo ở mọi trang): xóa/di chuyển ảnh ở trang 1 → các trang khác còn ảnh.
4. Thêm hình (mũi tên, chữ nhật…) và xuất: hình hiển thị đủ; nút xuất giữ biểu tượng.
5. OCR lại bằng tốt nghiệp ở 300 DPI, tiếng Việt: so sánh với kết quả cũ (họ tên, ngày sinh, số hiệu).
6. PDF → Word/Excel với 2–3 file có bảng kẻ ô, bảng không kẻ, bảng nhiều trang.
7. `npm install && npm test` trên máy có mạng: kỳ vọng toàn bộ đạt, gồm `region-behavior` và `edit-fidelity`.

## 8. Việc nên làm tiếp (theo thứ tự rủi ro tăng dần)

1. Cảnh báo khi đóng tab lúc còn chỉnh sửa chưa lưu (`beforeunload`) — cần xác định đúng thời điểm "đã lưu".
2. Chuyển xuất PDF của tab Chỉnh sửa sang Web Worker (hiện chạy trên luồng chính, file lớn có thể làm đơ trang vài giây).
3. Hỗ trợ chữ trong Form XObject cho `stripOriginals`.
4. PDF→Word/Excel: cần **file PDF mẫu thật** để đo và tinh chỉnh; không nên chỉnh khi không có mẫu.
5. Tiền xử lý ảnh trước OCR chỉ nên thêm nếu đo được lợi ích trên mẫu thật (thử trên mẫu hiện tại cho kết quả ngược lại).

## 9. Lưu ý vận hành & pháp lý

- Công cụ sửa PDF **không** nên được dùng để thay đổi nội dung giấy tờ do cơ quan nhà nước cấp (bằng cấp, căn cước, giấy chứng nhận…) cho giống bản gốc. Nếu thông tin trên giấy tờ sai, cần xin cấp lại/đính chính tại nơi cấp.
- Với bản scan (chỉ là ảnh), không thể "sửa chữ" như Word; chỉ có thể OCR để lấy chữ, hoặc che/đè (kém đẹp trên nền vân).

## 10. Bản đồ các file đã thay đổi so với bản gốc ban đầu

| File | Thay đổi |
|---|---|
| `public/legacy/10-core.js` | Mục 3.1 #1–#3; vùng gỡ chữ khớp ô che (3.2 C); tích hợp `stripOriginals` (v10) |
| `public/legacy/50-d.js` | OCR thử lại PSM 11 (3.1 #4); chữ ẩn Tr 3 khi nén (v10) |
| `public/legacy/40-c.js` | Dựng lưới bảng từ đường kẻ cho PDF→Excel (v10) |
| `src/features/stripOriginals.js` | Tính năng gỡ chữ/ảnh gốc (v10) + vá 3.2 A, B |
| `src/features/editorWordRibbon.js`, `src/main.js` | Bỏ nhánh "chọn vùng" cũ; nạp `stripOriginals` (v10) |
| `package.json` | Nối các test mới vào `test:ui` |
| `tests/` | Thêm `commit-pending`, `ocr-fallback`, `strip-originals` (v10), `strip-shared-resources`, `strip-no-leak`, `w2x-grid` |
| `HANDOVER.md` | Tài liệu này |

---

## 11. Đợt kiểm toán thứ hai (v10.1) — xử lý các mục P0 từ báo cáo đánh giá

| Mục | Trạng thái | Chi tiết |
|---|---|---|
| **P0 — Redact rò rỉ nội dung gốc** | **Đã sửa + có test** | Đã tái hiện: sau `removePage`, chữ gốc còn trong file, giá trị ô biểu mẫu AcroForm và XMP cũng còn. Thêm `src/features/redactScrub.js`: gỡ ô biểu mẫu của trang đã che → (tùy chọn) bỏ XMP/Info → vô hiệu hóa trang gốc còn bị dấu trang/liên kết tham chiếu → `pruneUnreferenced`. Sau khi lưu, `verifyRedactedBytes` nạp lại file; **không xác nhận được thì hủy xuất**. Tệp đính kèm, dấu trang, XMP (khi không bật xóa metadata) được cảnh báo, không xóa âm thầm. |
| **P0 — Gỡ chữ gốc chưa đảm bảo mọi loại PDF** | **Đã sửa phần trung thực; giới hạn thuật toán còn** | `stripOriginals` trả `unconfirmed` = số vùng chữ/ảnh không xác nhận được là đã gỡ. Hộp thoại sau khi xuất ở tab Chỉnh sửa nêu rõ các mục này và hướng sang công cụ "Che thông tin". Chưa làm: chữ trong Form XObject, stream nhiều Filter/DecodeParms, ước lượng dịch chuyển chữ chính xác. |
| **P0 — PDF.js cũ** | **Chưa nâng cấp (cần máy có mạng)** | Biện pháp giảm thiểu CVE-2024-4367 (`isEvalSupported:false`) có test canh giữ `pdfjs-eval-guard`. Khi nâng cấp lên ≥ 4.2.67: chạy lại `pdf-suite`, `strip-*`, `redact-scrub`, kiểm tra worker, font chuẩn và OCR. |

Test mới: `redact-scrub`, `strip-confirm`, `pdfjs-eval-guard` (đã nối vào `npm run test:ui`).

Chưa làm: Margin Engine V2, cảnh báo đóng tab khi chưa lưu, XHR đồng bộ trong `04-lazy-libs.js`, Web Worker, OCR/Word/Excel với file thật, Node/CSP.

Khi dùng Redact cho tài liệu nhạy cảm: bật "Xóa siêu dữ liệu", đọc các cảnh báo sau khi xuất, mở file đầu ra và thử Ctrl+F phần đã che trước khi chia sẻ.

---

## 12. Đợt 3 (v10.2): Margin Engine V2, cảnh báo chưa lưu, tải thư viện, thanh danh sách file

| Hạng mục | Thay đổi |
|---|---|
| **Canh lề** | Nguyên nhân: hệ số co bị chặn `min(..., 1)` nên giảm lề (vd 20→2 mm) không phóng to nội dung; trình Chỉnh sửa còn lấy cả trang làm "nội dung" và bỏ qua checkbox "Bỏ lề trắng cũ". Sửa: `applyPageMarginTransform` (50-d.js) cho phép phóng to tối đa 6 lần khi đã nhận diện được vùng nội dung thật (không có vùng nội dung thì vẫn chỉ thu nhỏ để không cắt mất lề trang); engine được xuất ra `window.PDFMarginEngine`; nút Canh lề của trình Chỉnh sửa và chuỗi 1-click đều gọi chung `runMarginEngine` (editorWordRibbon.js). Giữ nguyên tỷ lệ (một hệ số cho cả hai chiều), tự căn giữa, hỗ trợ trang xoay và khổ khác nhau. Chưa có chế độ co giãn độc lập hai chiều (không bắt buộc). |
| **Chưa lưu** | `editorIsDirty()` + `beforeunload` (10-core.js). Chỉ đặt "đã lưu" SAU KHI xuất thành công; thao tác cả tài liệu (canh lề, xóa trang trắng, che thông tin...) cũng tính là chưa lưu. |
| **Tải thư viện** | `04-lazy-libs.js`: tải bất đồng bộ có timeout 30 s, thử lại 2 lần, báo lỗi bằng toast, tải sẵn khi trình duyệt rảnh. Đường XHR đồng bộ vẫn còn như dự phòng cuối cùng (mã cũ đọc biến toàn cục đồng bộ) nhưng hầu như không còn bị dùng. |
| **Thanh danh sách file** | Các công cụ ở tab Chuyển đổi/Công cụ PDF: khung "DANH SÁCH FILE" thu gọn thành một thanh có tiêu đề + trạng thái ("Đang chọn tất cả 5/5 file", "Đang chọn 2/5 file", "✅ n đã xong"); bấm để sổ danh sách. Danh sách trống thì mở sẵn (có hướng dẫn kéo thả), có file đầu tiên thì tự thu gọn, có kết quả mới thì tự mở để thấy nút tải. |

Test mới: `margin-engine` (4 hướng xoay, lề 2/20/50 mm; thử với mã cũ thì thất bại), `unsaved-warning`. Chưa chạy trình duyệt thật cho thanh danh sách file — cần xem bằng mắt.

Bổ sung v10.2.1 (thanh danh sách file): khung xem trước chỉ hiện khi danh sách đã thu gọn và lấp đầy phần còn lại (không còn khoảng trống). Mỗi dòng có nút "👁 Xem trước": bấm thì danh sách thu gọn và hiện bản xem trước của file đó (PDF dùng HViewer, ảnh hiển thị trực tiếp). Công cụ ảnh (Ảnh → PDF...) trước đây không có xem trước nay đã có.


---

## 13. Kiểm toán bản v10.2.1 (lần 3)

Đã đọc toàn bộ thay đổi của v10.2.1 so với v10.1 và chạy lại toàn bộ test. Kết luận: **không có lỗi cú pháp, các bản sửa trước được giữ nguyên, nhưng có 1 lỗi thật và 2 điểm nhỏ** (đã sửa).

| Mức | Phát hiện | Nguyên nhân | Sửa |
|---|---|---|---|
| **Trung bình** — mất dữ liệu không cảnh báo | **Xóa trang hiện tại** và **Thêm trang trống** xong rồi đóng tab: trình duyệt **không cảnh báo chưa lưu** | `editorLoadBytes(bytes, name, preservePage=false)` coi `false` là "vừa mở file mới" và xóa cờ chưa lưu; hai thao tác này nạp lại tài liệu đã sửa với `false` (để về trang 1) | Thêm `window.editorMarkDocDirty()` (10-core.js), gọi ngay sau hai lời gọi trong `editorWordRibbon.js` |
| Thấp | Thanh danh sách file tự **đóng nhầm** khi đổi công cụ rồi quay lại (nút tải kết quả bị giấu) | Bộ đếm `lastDoneCount`/`prevTotal` dùng chung cho mọi công cụ | Bộ đếm theo từng công cụ (`barSt[tool]`) |
| Thấp | Xóa hết file khỏi danh sách nhưng tài liệu xem trước vẫn bị giữ trong bộ nhớ | Nhánh thoát sớm mới của `updateToolPreview` không gọi `prevViewer.clear()` như bản cũ | Danh sách rỗng → `prevViewer.clear()`, `prevId = null` |

Test mới (đều **thất bại trên v10.2.1 nguyên bản, đạt sau khi sửa**): `unsaved-docops`, `list-bar`.

Đã kiểm tra, không có vấn đề:
- `redactScrub.js` bản mới: xóa ô biểu mẫu tại chỗ, vô hiệu hóa mọi trang gốc đã bỏ rồi dọn mồ côi, `verifyRedactedBytes` kiểm tra cả trang gốc lẫn widget còn trỏ tới trang đã che. Test `redact-scrub` đạt (các test được rút gọn nhưng không bị nới lỏng).
- Cảnh báo chưa lưu: tham số `preservePage` có thật; biến `editorSigs`, `addedTexts` tồn tại; trạng thái chỉ được coi là đã lưu sau khi xuất thành công.
- Margin Engine V2: `contentBox`, `trimWhitespace` đúng phạm vi; ô `rb-mg-trim-whitespace` có trong ribbon; `PDFMarginEngine` được dùng bởi ribbon.
- Tải thư viện: thử lại và hủy script lỗi đúng; gói phông ~2,2 MB (timeout 30 s cần ≥ 75 KB/s — đường truyền rất chậm sẽ thấy thông báo lỗi và có thể thử lại).

Ghi nhận (không sửa, tùy bạn):
- Tải sẵn phông + fontkit (~2,2 MB) khi trình duyệt rảnh sẽ tốn dữ liệu di động ở lần truy cập đầu (service worker sẽ cache nên chỉ một lần).
- `tests/w2x-grid.test.py` không nằm trực tiếp trong `package.json` (được gọi qua `w2x-grid.test.cjs`) — đúng thiết kế.
- Chưa chạy trình duyệt thật cho thanh danh sách file và cảnh báo chưa lưu; `region-behavior` và `edit-fidelity` cần `jsdom` (chạy `npm install && npm test`).

---

## 14. v10.2.2 — hai lỗi chữ ký
- **Không kéo được chữ ký trong trình Chỉnh sửa:** khung chọn vùng (10-core.js, `beginRegionSelect`, nghe ở pha capture) coi chữ ký là "vùng trống", gọi `preventDefault/stopPropagation` nên trình kéo của `.editor-sig-box` không nhận được sự kiện (và hiện thông báo "Không có đối tượng nằm trọn trong khung"). Sửa: thoát sớm khi bấm vào `.editor-sig-box`.
- **Tab Ký tên báo "Cannot read properties of null (reading 'sendWithPromise')" khi xuất:** tài liệu pdf.js (`st.pdf`) đã bị hủy nên `getPage` lỗi. Sửa (sign.js): `ensurePdf()` kiểm tra tài liệu còn dùng được, nếu không thì mở lại từ `st.bytes`; gọi trước khi vẽ trang và trước khi xuất. Chưa xác định được chính xác nơi nào hủy tài liệu; lỗi được chặn ở chỗ dùng.
- Test: `sig-fixes` (có thử: bỏ dòng thoát sớm thì test báo lỗi).

---

## 15. Bản gộp cuối (v10.2.2 + kiểm toán)

Bản này = **v10_2_2 của bạn** (sửa chữ ký) **+** các bản sửa của đợt kiểm toán (mục 13) **+** một bản sửa mới:

| Mức | Phát hiện | Sửa |
|---|---|---|
| Thấp | `ensurePdf()` (sign.js): nếu nhiều lần vẽ trang chạy cùng lúc khi tài liệu pdf.js đã bị hủy thì **mở lại nhiều lần và bỏ rơi các bản cũ** (đã tái hiện: 3 lần gọi → mở 3 lần, rò 2 bản) | Dùng chung một lần mở lại qua `st.ensuring`; lỗi không làm kẹt lần sau. Test `sig-ensure-race` (thất bại trên bản cũ, đạt trên bản mới) |

Danh sách test (chạy `npm test`): ngoài các test ở các mục trước còn có `sig-fixes`, `sig-ensure-race`, `unsaved-docops`, `list-bar`.

**Trước khi giao khách — nhắc lại những gì CHƯA được kiểm chứng:** chạy trên trình duyệt thật (Chrome/Edge/Firefox, điện thoại); `region-behavior` và `edit-fidelity` (cần `jsdom`); `npm run build` sạch; nâng cấp PDF.js (hiện 3.x, đã có biện pháp giảm thiểu CVE-2024-4367 và test canh giữ). Xem mục 7 để có danh sách thử tay.

---

## 16. Bản v10.3 — nâng cấp PDF.js 6.2.108 và kiểm thử trên trình duyệt thật

### 16.1 Những gì đã được kiểm chứng và bằng cách nào

| Việc | Kết quả | Cách kiểm chứng |
|---|---|---|
| Nâng PDF.js 3.11.174 → **6.2.108** (đã vá CVE-2024-4367) | Đã áp dụng | So sánh hành vi 3.11 và 6.2 trên **Chromium thật** qua đúng các lệnh app gọi: viewport, ảnh vẽ ra, vị trí chữ, vị trí ảnh, ảnh JPEG2000 → trùng khớp (vẽ lệch tối đa 1/255) |
| Sửa/lưu chữ ở tab Chỉnh sửa (gõ rồi bấm Lưu không blur) | Đạt trên pdf.js 3.11 và 6.2 | E2E trình duyệt; **bản gốc ban đầu thất bại** (file xuất vẫn là chữ cũ) |
| Redact — không rò dữ liệu gốc | Đạt (file ASCII và file tiếng Việt phông nhúng, 1 và 2 trang) | E2E + đọc thô từng đối tượng + đếm **luồng chữ mồ côi**; **bản gốc rò** ở cả hai file |
| Ký tên: vẽ, lưu, nhân bản mọi trang (kể cả trang xoay 90°), xuất | Đạt | E2E trình duyệt; **bản gốc thất bại** (xem 16.3) |
| Bộ test đơn vị | 26/28 đạt (hai test cần `jsdom` chưa chạy được: `region-behavior`, `edit-fidelity`) | `node tests/<tên>` |

Bộ kịch bản trình duyệt nằm ở `tests/e2e/run.mjs` — 13 kiểm tra: tải trang, tương thích pdf.js (JPEG2000, `destroy`, tiếng Việt), sửa-lưu, Redact ×2 file, ký tên.
Trên bản gốc ban đầu bộ này đạt 7/12 (5 lỗi đúng các lỗi đã nêu), trên v10.3 đạt 13/13.

### 16.2 Phát hiện khi nâng cấp pdf.js (và đã xử lý)

| # | Phát hiện | Hậu quả nếu bỏ qua | Xử lý |
|---|---|---|---|
| 1 | pdf.js ≥ 5 **chỉ có dạng ESM** (`.mjs`), còn `10-core.js` cần biến toàn cục `pdfjsLib` ngay khi nạp script (dòng 43/54) | Thư viện không nạp được | Đóng gói bản `legacy` thành script thường (IIFE) bằng esbuild: `public/vendor/pdf.min.js`; worker `pdf.worker.min.js`. Dùng bản **legacy** để chạy được trên trình duyệt đời cũ hơn |
| 2 | `PDFDocumentProxy.destroy()` **bị bỏ** (mã gọi ~30 chỗ, nhiều chỗ không có try/catch, ví dụ ngay sau khi OCR xong) | `TypeError` cuối OCR/thao tác | Lớp tương thích trong `index.html` + `src/main.js`: bổ sung `doc.destroy()` → `loadingTask.destroy()` |
| 3 | pdf.js ≥ 5 cần **`wasmUrl`** để giải mã **JPEG2000 / JBIG2 / ICC** | **Ảnh JPEG2000 hiện TRẮNG, không báo lỗi** (file scan hay dùng định dạng này) | Chép wasm vào `public/vendor/pdfjs/6.2.108/wasm/`; lớp tương thích tự đặt `wasmUrl`. Đã kiểm chứng pixel trùng 3.11 |
| 4 | `vercel.json` cache `/vendor/*` kiểu **`immutable` 1 năm**; thay file cùng URL ⇒ người dùng cũ kẹt bản cũ hoặc **lệch phiên bản pdf.js/worker** ("API 3.11 không khớp Worker 6.2") | PDF không mở được với một số người dùng | **Phiên bản nằm trong URL**: `pdf.min.js?v=6.2.108`, `pdf.worker.min.js?v=6.2.108`, thư mục `pdfjs/6.2.108/wasm/`; service worker tăng `pdftool-vendor-v2` |
| 5 | `copy-vendor.mjs` (chạy ở `postinstall` và `build`) sẽ **ghi đè** lại pdf.js 3.11 từ `node_modules` | Mỗi lần build quay về bản cũ | Bỏ khỏi `copy-vendor`; thêm chốt chặn: sai phiên bản / thiếu wasm → **dừng build** |
| 6 | Nhỏ: ở chế độ `ENABLE_FORMS` pdf.js 6 vẽ thêm viền ô tích | Thẩm mỹ (viền nằm dưới ô nhập HTML của tab Điền biểu mẫu) | Chưa xử lý, chấp nhận |
| 7 | Nhỏ: `getTextContent` không còn trả mục chữ rỗng cho mỗi cuối dòng | Không ảnh hưởng (mọi nơi dùng đã bỏ qua mục rỗng) | Không cần |

### 16.3 Lỗi thật của ứng dụng tìm ra nhờ chạy trình duyệt thật

**Tab Ký tên không lưu được chữ ký vẽ tay sau khi đã mở PDF** (có từ bản gốc ban đầu).
`sign.js` dùng cùng thuộc tính `st.mode` cho chế độ tạo chữ ký (`draw`/`img`) và chế độ phóng to (`width`/`page`/`zoom`/`actual`). Mở PDF đặt `st.mode='width'`, phóng to/cuộn chuột cũng ghi đè → nút "Lưu chữ ký này" kiểm tra `st.mode === 'draw'` thất bại và báo "Hãy vẽ hoặc chọn ảnh chữ ký trước". Sửa: tách `st.sigMode` (tạo chữ ký) và `st.mode` (phóng to). Test: `sign-mode` (thất bại trên mã cũ), E2E ký tên.

### 16.4 Cách nâng cấp pdf.js lần sau (cần máy có mạng)

```bash
npm install pdfjs-dist@<phiên bản> --save-exact   # cập nhật package.json + package-lock.json
npm run vendor:pdfjs                              # đóng gói lại, cập nhật mọi tham chiếu phiên bản (index.html, main.js, 10-core.js, sw.js, copy-vendor)
npm test && npm run build && npm run test:e2e     # xem 16.5
```
Kết quả đóng gói **tái lập được** (tạo lại 6.2.108 cho file giống hệt từng byte). Cần Node ≥ 22.13 cho gói `pdfjs-dist` 6.

> **Việc cần làm một lần trên máy có mạng:** `package.json` / `package-lock.json` vẫn khai báo `pdfjs-dist ^3.4.120` (chỉ còn dùng cho vài test, **không** được đưa vào app). Mình không cập nhật được `package-lock.json` khi không có mạng, và sửa `package.json` mà không sửa lock sẽ làm `npm ci` báo lỗi. Hãy chạy lệnh `npm install pdfjs-dist@6.2.108 --save-exact` ở trên để công cụ quét bảo mật (Dependabot / npm audit) không còn báo bản 3.x.

### 16.5 Chạy kiểm thử trình duyệt thật (Chrome / Edge) trên máy bạn

```bash
npm ci && npm test            # kỳ vọng: toàn bộ đạt, gồm region-behavior và edit-fidelity (cần jsdom)
npm run build
npm i -D playwright && npx playwright install chromium   # một lần
npm run test:e2e                                          # Chromium của Playwright
E2E_CHANNEL=chrome npm run test:e2e                       # Google Chrome đã cài
E2E_CHANNEL=msedge npm run test:e2e                       # Microsoft Edge đã cài
```
Kỳ vọng: `13/13 đạt`. Thêm `E2E_KEEP=1` để giữ lại file xuất (PDF đã sửa/che/ký) và mở xem bằng mắt.

### 16.6 CHƯA được kiểm chứng (nói thẳng)

- **`npm ci`, `npm run build` (Vite), `npm test` đầy đủ:** môi trường kiểm toán không có mạng. Thay thế: dựng bản chạy được bằng esbuild từ cùng mã nguồn để thử trong trình duyệt; test đơn vị chạy bằng thư viện dựng tạm. `region-behavior`, `edit-fidelity` (cần `jsdom`) chưa chạy.
- **Trình duyệt:** chỉ Chromium headless (Playwright). **Chưa** thử Google Chrome/Edge bản chính thức, Firefox, Safari, điện thoại, trình duyệt trong Zalo.
- **OCR, PDF→Word, PDF→Excel:** cần tải Tesseract.js (mô hình tiếng Việt) và Pyodide/PyMuPDF từ CDN nên **không chạy được offline**. Chỉ kiểm chứng gián tiếp: phần vẽ trang bằng pdf.js (dùng cho OCR) và `destroy()` đã được kiểm chứng. Logic dựng lưới bảng và quy tắc OCR thử lại được test bằng dữ liệu giả/số đo. **Cần thử tay** với file thật (hóa đơn, bảng tài chính, bằng quét).
- **JBIG2 và ICC (qcms):** wasm đã kèm theo và cơ chế giống JPEG2000 (đã kiểm chứng), nhưng **chưa có file mẫu** để thử riêng.
- **File lớn** (100/500 trang), bộ nhớ sau khi mở/đóng nhiều lần, thao tác hủy giữa chừng: chưa thử.
- **Service worker** trên trình duyệt thật (cập nhật từ bản cũ lên bản mới): chỉ test bằng mô phỏng (`sw.test.cjs`). Nên thử: mở bản cũ → triển khai bản mới → tải lại → PDF vẫn mở được.
- Chế độ offline cho ảnh JPEG2000/JBIG2: wasm chỉ được cache sau lần dùng đầu (không nằm trong danh sách tải sẵn).

## 11. v11 — OCR tự động cho PDF → Word / Excel (bản scan ra chữ sửa được)

**Vấn đề:** trang scan chỉ có ảnh nên PDF → Word/Excel xuất ra **hình** (báo cáo chất lượng cũ cũng ghi "chưa tách được chữ khỏi ảnh nền"); muốn có chữ phải tự chạy tab OCR trước.

**Cách làm (`public/legacy/55-ocr-rebuild.js`, `window.PDFOcrRebuild`):** với trang được phân loại `scan` / `ocrlayer` (trong khoảng trang người dùng chọn): vẽ trang → kéo giãn tương phản → **làm thẳng trang nghiêng 0,3°–6°** (đo bằng hình chiếu theo hàng) → **tìm đường kẻ bảng** (đoạn đen liên tục, cho phép đứt nhỏ; bỏ khung sát mép trang và mảng đen đặc) rồi xóa chúng khỏi ảnh → Tesseract (PSM 3, thử lại PSM 11 theo đúng quy tắc tab OCR) → **tách dòng chữ thành đoạn riêng** theo đường kẻ dọc / khoảng trống > 2,2× chiều cao chữ (mỗi ô bảng một đoạn) → dựng lại trang bằng **chữ thật (font Unicode nhúng) + đường kẻ vector** thay trang ảnh; trang khác sao chép nguyên vẹn. PDF dựng lại đi vào đúng bộ chuyển cũ (pdf2docx / PyMuPDF) nên bảng, đoạn văn, chuẩn hóa font đều dùng lại.

**Giao diện:** ô "Tự động OCR trang scan" (mặc định bật) + chọn ngôn ngữ + DPI ở cả tab Word và Excel. Excel chế độ "Giống PDF gốc" (ảnh từng trang) không OCR. OCR lỗi (mất mạng, thiếu dữ liệu ngôn ngữ) **không làm hỏng việc chuyển**: giữ file gốc và ghi cảnh báo vào báo cáo. Báo cáo chất lượng nêu số trang đã OCR, số trang đã làm thẳng, trang đọc kém.

**Đã kiểm thử tự động (`tests/ocr-rebuild.test.cjs`, ~60 kiểm thử):** góc nghiêng + chiều xoay đúng; đường kẻ (6 ngang × 5 dọc, bỏ khung mép/mảng đặc/hàng chữ); tách đoạn; dữ liệu Tesseract giả; dựng PDF thật bằng pdf-lib + fontkit (giữ khổ/thứ tự trang, có chữ + Tc + đường kẻ, không còn ảnh scan); chọn trang OCR, dải trang, lỗi, hủy, chế độ ảnh; nối dây index.html / sw.js.

**CHƯA kiểm chứng (cần thử tay trên trình duyệt có mạng):** chạy Tesseract.js thật; chất lượng đọc tiếng Việt có dấu; pdf2docx/PyMuPDF dựng bảng từ PDF vừa dựng; thời gian/RAM với file nhiều trang (OCR ~vài chục giây/trang). Ngưỡng cần chỉnh nếu mẫu thật cho kết quả xấu: `GAP_FACTOR`, `MIN_CONF`, `MAX_SKEW`, độ dài tối thiểu đường kẻ (5% cạnh ngắn) trong `detectRules`.

**Giới hạn đã biết:** không nhận dạng chữ in đậm/nghiêng/cỡ chữ gốc (mọi chữ dùng một font); đường kẻ viền chấm/nét đứt dài hoặc bảng không viền chỉ dựa vào cột chữ; scan nghiêng > 6° hoặc cong (chụp bằng điện thoại) không làm thẳng được; ảnh/logo/con dấu trên trang scan không được giữ lại trong Word/Excel; trang `ocrlayer` (đã có OCR ẩn) bị OCR lại chứ không tái dùng lớp chữ cũ. **Tab OCR (tạo PDF tìm kiếm được) cố ý không đổi** vì HANDOVER mục 5 cho thấy chưa có số đo ủng hộ thêm tiền xử lý.

Danh sách thử tay thêm (mục 7): (a) scan A4 có bảng kẻ ô → Word: bảng thành bảng Word, chữ sửa được; (b) cùng file → Excel: mỗi ô một ô Excel; (c) scan nghiêng ~2° → đọc đúng; (d) tắt mạng → vẫn ra file (hình) kèm cảnh báo; (e) bấm Hủy giữa lúc OCR → dừng ngay.

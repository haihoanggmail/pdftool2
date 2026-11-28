// OCR dựng lại trang scan (55-ocr-rebuild.js): làm thẳng trang, đường kẻ bảng, tách đoạn chữ, dựng PDF chữ thật.
// Phần cần trình duyệt/Tesseract (rebuild) không chạy được ở đây; kiểm thử các hàm thuần + dựng PDF bằng pdf-lib thật.
const { ROOT, LEG, fs, baseCtx, load, makePdf, fontBytes, ok, done } = require('./helpers.cjs');

const ctx = baseCtx({ document: undefined });
load(ctx, LEG + '55-ocr-rebuild.js');
const T = ctx.PDFOcrRebuild._t;

// ---------- ảnh nhị phân giả: các "dòng chữ" là chuỗi khối nhỏ, có thể nghiêng ----------
function textBin(w, h, slope, lines) {
    const bin = new Uint8Array(w * h);
    for (let k = 0; k < lines; k++) {
        for (let x = 60; x < w - 60; x += 28) {
            const y0 = Math.round(90 + k * 44 - x * slope);
            for (let dy = 0; dy < 9; dy++) for (let dx = 0; dx < 20; dx++) {
                const y = y0 + dy, xx = x + dx;
                if (y >= 0 && y < h && xx < w) bin[y * w + xx] = 1;
            }
        }
    }
    return bin;
}
const toRGBA = (bin, w, h) => { const a = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const v = bin[i] ? 0 : 255; a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v; a[i * 4 + 3] = 255; } return a; };

// 1) độ nghiêng
{
    const W = 800, H = 640;
    const flat = T.estimateSkew(textBin(W, H, 0, 12), W, H);
    ok(Math.abs(flat.angle) <= 0.2, 'trang thẳng: góc ~0 (' + flat.angle + ')');
    const tilt = Math.atan(0.026) * 180 / Math.PI;           // ~1,49°
    const bin = textBin(W, H, 0.026, 12);
    const est = T.estimateSkew(bin, W, H);
    ok(Math.abs(est.angle - tilt) <= 0.3, 'nhận ra độ nghiêng ~' + tilt.toFixed(2) + '° (đo ' + est.angle + '°)');
    ok(est.gain > 1.03, 'độ chênh điểm đủ để áp dụng (' + est.gain.toFixed(2) + ')');
    // xoay theo góc đo rồi đo lại -> gần 0 (đúng chiều xoay)
    const rot = T.rotateRGBA(toRGBA(bin, W, H), W, H, est.angle);
    const after = T.estimateSkew(T.binarize(T.toGray(rot, W, H), W, H), W, H);
    ok(Math.abs(after.angle) <= 0.35, 'sau khi xoay: còn lệch ~' + after.angle + '° (chiều xoay đúng)');
    const wrong = T.rotateRGBA(toRGBA(bin, W, H), W, H, -est.angle);
    const aw = T.estimateSkew(T.binarize(T.toGray(wrong, W, H), W, H), W, H);
    ok(Math.abs(aw.angle) > 2, 'xoay ngược chiều thì lệch gấp đôi (' + aw.angle + '°) — xác nhận quy ước góc');
    const few = T.estimateSkew(new Uint8Array(W * H), W, H);
    ok(few.angle === 0, 'trang trống: không đoán góc');
}

// 2) đường kẻ bảng: lưới 4 cột x 5 hàng + chữ + khung sát mép + mảng đen đặc
{
    const W = 1200, H = 900;
    const bin = new Uint8Array(W * H);
    const hl = (y, x0, x1, t) => { for (let d = 0; d < t; d++) for (let x = x0; x <= x1; x++) bin[(y + d) * W + x] = 1; };
    const vl = (x, y0, y1, t) => { for (let d = 0; d < t; d++) for (let y = y0; y <= y1; y++) bin[y * W + x + d] = 1; };
    const ys = [200, 280, 360, 440, 520, 600], xs = [100, 300, 600, 900, 1100];
    ys.forEach(y => hl(y, 100, 1100, 3));
    xs.forEach(x => vl(x, 200, 600, 3));
    // đường đứt quãng nhỏ (scan kém) vẫn nhận
    for (let x = 400; x < 420; x++) bin[400 * W + x] = 0;
    // chữ: khối ngắn, không được nhận là đường kẻ
    for (let k = 0; k < 6; k++) for (let x = 120; x < 1000; x += 40) for (let dy = 0; dy < 9; dy++) for (let dx = 0; dx < 22; dx++) bin[(650 + k * 30 + dy) * W + x + dx] = 1;
    // khung sát mép trang (phải bị bỏ) + mảng đen đặc 40px (không phải đường kẻ)
    hl(5, 5, W - 6, 3); hl(H - 8, 5, W - 6, 3); vl(6, 5, H - 6, 3); vl(W - 9, 5, H - 6, 3);
    for (let y = 700; y < 740; y++) for (let x = 100; x < 700; x++) bin[y * W + x] = 1;
    const r = T.detectRules(bin, W, H, 200);
    ok(r.h.length === 6, 'tìm đủ 6 đường kẻ ngang (có ' + r.h.length + ')');
    ok(r.v.length === 5, 'tìm đủ 5 đường kẻ dọc (có ' + r.v.length + ')');
    ok(r.h.every(l => l.t <= 4) && Math.abs(r.h[0].pos - 201) <= 1.5, 'vị trí & độ dày đúng (y≈201, t=' + r.h[0].t + ')');
    ok(r.h[0].s <= 102 && r.h[0].e >= 1098, 'đường ngang đi hết chiều rộng bảng');
    ok(!r.h.some(l => l.pos < 30 || l.pos > H - 30) && !r.v.some(l => l.pos < 30 || l.pos > W - 30), 'khung sát mép trang bị bỏ');
    ok(!r.h.some(l => l.pos > 690 && l.pos < 760), 'mảng đen đặc / hàng chữ không bị nhận là đường kẻ');

    // xóa đường kẻ khỏi ảnh nhưng giữ chữ
    const rgba = toRGBA(bin, W, H);
    T.eraseRules(rgba, bin, W, H, r);
    ok(rgba[(201 * W + 500) * 4] === 255, 'điểm trên đường kẻ đã được xóa');
    ok(rgba[((650 + 3) * W + 125) * 4] === 0, 'điểm của chữ vẫn còn');
}

// 3) làm sạch ký tự và tách đoạn
{
    ok(T.cleanToken('|') === '' && T.cleanToken(' _ ') === '' && T.cleanToken('-----') === '', 'bỏ ký tự rác từ đường kẻ');
    ok(T.cleanToken(' Nguyễn ') === 'Nguyễn' && T.cleanToken('-') === '-' && T.cleanToken('1.250.000') === '1.250.000', 'giữ chữ/số hợp lệ, kể cả dấu gạch đơn');
    const mk = (t, x0, x1) => ({ t: t, x0: x0, x1: x1, y0: 100, y1: 120 });
    const words = [mk('Họ', 10, 40), mk('và', 48, 70), mk('tên', 78, 110), mk('Ngày', 300, 350), mk('sinh', 358, 395)];
    const a = T.segmentLine(words, [], 2.2);
    ok(a.length === 2 && a[0].text === 'Họ và tên' && a[1].text === 'Ngày sinh', 'khoảng trống lớn => tách thành 2 cột');
    const b = T.segmentLine([mk('A', 10, 30), mk('B', 44, 60), mk('C', 70, 90)], [37], 2.2);
    ok(b.length === 2 && b[0].text === 'A' && b[1].text === 'B C', 'đường kẻ dọc nằm giữa 2 từ => tách ô');
    const c = T.segmentLine([mk('A', 10, 30), mk('B', 36, 60)], [200], 2.2);
    ok(c.length === 1 && c[0].text === 'A B', 'đường kẻ ở xa không làm ngắt câu');
    ok(T.segmentLine([], [], 2.2).length === 0, 'dòng rỗng');
}

// 4) từ kết quả Tesseract giả -> đoạn chữ
{
    const w = (text, x0, x1, y0, y1, c) => ({ text: text, confidence: c, bbox: { x0: x0, x1: x1, y0: y0, y1: y1 } });
    const res = { data: { blocks: [{ paragraphs: [{ lines: [
        { baseline: { x0: 100, y0: 178, x1: 500, y1: 178, has_baseline: true }, words: [w('Tổng', 100, 160, 150, 185, 92), w('cộng', 168, 230, 150, 185, 90), w('|', 240, 244, 140, 190, 60), w('1.250.000', 520, 640, 150, 185, 88), w('rác', 300, 330, 150, 185, 12)] },
        { words: [w('Dòng', 100, 150, 220, 250, 95)] }
    ] }] }] } };
    const ex = T.extractSegments(res, { h: [], v: [{ pos: 400 }] });
    ok(ex.segs.length === 3, 'ba đoạn: 2 ô dòng 1 (tách theo đường kẻ dọc x=400) + dòng 2 (có ' + ex.segs.length + ')');
    ok(ex.segs[0].text === 'Tổng cộng' && ex.segs[1].text === '1.250.000' && ex.segs[2].text === 'Dòng', 'nội dung & thứ tự đúng, bỏ "|" và từ conf thấp');
    ok(ex.dropped === 1 && ex.words === 4, 'đếm từ giữ/bỏ (giữ ' + ex.words + ', bỏ ' + ex.dropped + ')');
    ok(ex.segs[0].base === 178 && ex.segs[2].base === 250 - 30 * 0.2, 'baseline lấy từ Tesseract; không có thì ước lượng từ đáy khung');
    ok(ex.conf > 80, 'độ tin cậy trung bình tính đúng (' + Math.round(ex.conf) + ')');
    const empty = T.extractSegments(null, null);
    ok(empty.segs.length === 0 && empty.words === 0, 'kết quả rỗng/lạ không ném lỗi');
}

// 5) quy tắc thử lại giống tab OCR
{
    ok(T.needsRetry(24) && T.retryIsBetter(24, 86) && !T.needsRetry(646) && !T.retryIsBetter(65, 80), 'quy tắc thử lại PSM 11 giống tab OCR');
}

// 6) dựng PDF thật bằng pdf-lib + fontkit: trang scan bị thay bằng chữ thật, trang khác giữ nguyên
(async () => {
    try {
        // pdf-lib và fontkit phải cùng một vm-context (như một trang web thật), nên tự dựng ở đây
        const vc = baseCtx();
        load(vc, ROOT + 'public/vendor/pdf-lib.min.js');
        load(vc, ROOT + 'public/vendor/fontkit.umd.min.js');
        load(vc, LEG + '55-ocr-rebuild.js');          // cùng context với pdf-lib, như trên trình duyệt
        const TB = vc.PDFOcrRebuild._t;
        const PDFLib = vc.PDFLib, fontkit = vc.fontkit || vc.window.fontkit;
        const fix = require('vm').runInContext('(function fix(o){ if (o===null||typeof o!=="object") return o; if (ArrayBuffer.isView(o)) return new Uint8Array(o.buffer,o.byteOffset,o.byteLength); if (Array.isArray(o)) return Array.from(o,fix); const r={}; for (const k of Object.keys(o)) r[k]=fix(o[k]); return r; })', vc);
        ok(!!fontkit, 'nạp được fontkit');
        const pre = await PDFLib.PDFDocument.create();
        fix([[400, 300], [595, 842], [300, 500]]).forEach(sz => pre.addPage(sz));
        // trang 2 giả làm trang scan: nhúng một ảnh PNG 1x1 phủ cả trang
        const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
        const im = await pre.embedPng(fix(png));
        pre.getPage(1).drawImage(im, { x: 0, y: 0, width: 595, height: 842 });
        const f0 = await pre.embedFont(PDFLib.StandardFonts.Helvetica);
        pre.getPage(0).drawText('Trang 1 giu nguyen', { x: 20, y: 150, size: 12, font: f0 });
        const src = fix(new Uint8Array(await pre.save()));

        const pages = [{
            index: 1, wPt: 595, hPt: 842, scale: 200 / 72,
            segs: [
                { text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', x0: 400, y0: 150, x1: 1100, y1: 190, base: 183 },
                { text: 'Tổng cộng', x0: 300, y0: 500, x1: 480, y1: 535, base: 528 }
            ],
            rules: { h: [{ pos: 480, s: 280, e: 1300, t: 3 }, { pos: 560, s: 280, e: 1300, t: 3 }], v: [{ pos: 280, s: 480, e: 560, t: 3 }, { pos: 1300, s: 480, e: 560, t: 3 }] }
        }];
        const out = await TB.buildPdf(PDFLib, fontkit, src, fix(fontBytes()), fix(pages));
        const rd = await PDFLib.PDFDocument.load(fix(new Uint8Array(out)));
        ok(rd.getPageCount() === 3, 'giữ nguyên số trang (3)');
        const sz = i => { const p = rd.getPage(i); return Math.round(p.getWidth()) + 'x' + Math.round(p.getHeight()); };
        ok(sz(0) === '400x300' && sz(1) === '595x842' && sz(2) === '300x500', 'giữ đúng khổ từng trang & đúng thứ tự');
        const inflate = require('zlib').inflateSync;
        const contentOf = p => {
            const c = p.node.Contents(); const parts = [];
            const add = s => { try { parts.push(inflate(Buffer.from(s.getContents())).toString('latin1')); } catch (e) { parts.push(Buffer.from(s.getContents()).toString('latin1')); } };
            if (typeof c.size === 'function' && typeof c.get === 'function') for (let i = 0; i < c.size(); i++) add(p.doc.context.lookup(c.get(i))); else add(c);
            return parts.join('\n');
        };
        const c2 = contentOf(rd.getPage(1));
        ok(/\bTj\b|\bTJ\b/.test(c2) && /\bTc\b/.test(c2), 'trang scan có lệnh vẽ chữ thật + giãn ký tự (Tc)');
        ok(/ l\b/.test(c2) && / m\b/.test(c2) && /\bS\b/.test(c2), 'trang scan có đường kẻ vector (m/l/S)');
        ok(!/\bDo\b/.test(c2), 'không còn lệnh vẽ ảnh scan (Do) trên trang đã dựng lại');
        ok(!/\/Subtype\s*\/Image/.test(Buffer.from(out).toString('latin1')), 'ảnh scan không còn trong file kết quả (nhẹ hơn khi đưa vào bộ chuyển)');
        const c1 = contentOf(rd.getPage(0));
        ok(/Tj|TJ/.test(c1), 'trang không scan được sao chép nguyên vẹn (còn chữ)');
        ok(out.length < src.length + 400000, 'kích thước kết quả hợp lý (' + out.length + ' byte)');
    } catch (e) { ok(false, 'dựng PDF: ' + (e && e.stack || e)); }

    // 7) nối dây trong bộ chuyển Word/Excel + giao diện
    const w2d = fs.readFileSync(LEG + '30-b.js', 'utf8'), w2x = fs.readFileSync(LEG + '40-c.js', 'utf8');
    const idx = fs.readFileSync(ROOT + 'index.html', 'utf8'), sw = fs.readFileSync(ROOT + 'public/sw.js', 'utf8');
    ok(/legacy\/55-ocr-rebuild\.js/.test(idx) && idx.indexOf('legacy/55-ocr-rebuild.js') > idx.indexOf('legacy/50-d.js') && idx.indexOf('legacy/55-ocr-rebuild.js') < idx.indexOf('legacy/60-e.js'), 'index.html nạp module sau 50-d.js, trước 60-e.js');
    ok(sw.includes('./legacy/55-ocr-rebuild.js'), 'service worker lưu sẵn module mới');
    ok(w2d.includes('PDFOcrRebuild.rebuild(') && w2d.includes("$('w2d-autoocr')"), 'PDF → Word gọi OCR tự động khi bật tùy chọn');
    ok(w2x.includes('PDFOcrRebuild.rebuild(') && w2x.includes("$('w2x-autoocr')"), 'PDF → Excel gọi OCR tự động khi bật tùy chọn');
    ok(/id="w2d-autoocr"/.test(idx) && /id="w2x-autoocr"/.test(idx), 'có ô chọn OCR tự động ở cả hai tab');
    ok(/catch \(eo\)[\s\S]{0,300}it\.ocrErr/.test(w2d) && /catch \(eo\)[\s\S]{0,300}it\.ocrErr/.test(w2x), 'OCR lỗi (mất mạng...) không làm hỏng việc chuyển đổi, chỉ cảnh báo');
    // 8) hành vi của ocrScanPages (trích nguyên văn từ 30-b.js / 40-c.js, chạy với giao diện giả)
    for (const [file, pre, nextFn] of [[w2d, 'w2d', 'function convertOne'], [w2x, 'w2x', 'function extractOne']]) {
        const a = file.indexOf('async function ocrScanPages'), b = file.indexOf('    ' + nextFn);
        const src = file.slice(a, b);
        const mkEnv = (over) => {
            const calls = [];
            const env = Object.assign({
                calls, cancelled: false, checked: true, mode: 'page',
                pages: [{ n: 1, cls: 'text' }, { n: 2, cls: 'scan' }, { n: 3, cls: 'ocrlayer' }, { n: 4, cls: 'scan' }, { n: 5, cls: 'empty' }],
                rebuild: async (bytes, idx, o) => { calls.push({ idx, o }); return { bytes: new Uint8Array([9, 9, 9]), stats: idx.map(i => ({ page: i + 1, words: 50, conf: 90, skew: 0, hRules: 0, vRules: 0, low: false })) }; }
            }, over || {});
            const f = new Function('env', `
                const $ = id => id === '${pre}-autoocr' ? { checked: env.checked } : id === '${pre}-ocr-lang' ? { value: 'vie' } : id === '${pre}-ocr-dpi' ? { value: '300' } : id === '${pre}-mode' ? { value: env.mode } : null;
                const window = { PDFOcrRebuild: env.noEngine ? null : { rebuild: env.rebuild } };
                const PDFJob = { isCancel: e => e && e.cancel };
                const setProgress = () => {};
                const it = { file: { name: 'a.pdf' }, analysis: { pages: env.pages } };
                Object.defineProperty(this === undefined ? {} : {}, 'x', { value: 1 });
                let cancelled; Object.defineProperty(env, 'c', { get: () => env.cancelled });
                ${src.replace('cancelled', 'env.cancelled').replace(/isCancelled: \(\) => cancelled/, 'isCancelled: () => env.cancelled').replace(/cancelled \|\| PDFJob/, 'env.cancelled || PDFJob')}
                return { it, run: (buf, pages) => ocrScanPages(it, buf, pages) };
            `);
            return { env, h: f(env) };
        };
        const buf = new Uint8Array([1, 2, 3]).buffer;
        let t = mkEnv();
        let out = await t.h.run(buf, null);
        ok(t.env.calls.length === 1 && JSON.stringify(t.env.calls[0].idx) === '[1,2,3]', pre + ': chỉ OCR trang scan + scan-đã-OCR (trang 2,3,4), bỏ trang chữ/trống');
        ok(t.env.calls[0].o.lang === 'vie' && t.env.calls[0].o.dpi === 300, pre + ': truyền đúng ngôn ngữ & DPI từ giao diện');
        ok(new Uint8Array(out).join() === '9,9,9' && JSON.stringify(t.h.it.ocr.pages) === '[2,3,4]', pre + ': dùng PDF đã dựng lại; ghi nhận trang đã OCR (đánh số từ 1)');
        t = mkEnv(); await t.h.run(buf, [0, 1, 3]);
        ok(JSON.stringify(t.env.calls[0].idx) === '[1,3]', pre + ': chỉ OCR trang nằm trong khoảng trang người dùng chọn');
        t = mkEnv(); out = await t.h.run(buf, [0, 4]);
        ok(t.env.calls.length === 0 && out === buf && !t.h.it.ocr, pre + ': khoảng trang không có trang scan -> không OCR, giữ nguyên file');
        t = mkEnv({ checked: false }); out = await t.h.run(buf, null);
        ok(t.env.calls.length === 0 && out === buf, pre + ': tắt tùy chọn -> không OCR');
        t = mkEnv({ noEngine: true }); out = await t.h.run(buf, null);
        ok(out === buf, pre + ': không có module OCR -> vẫn chuyển được');
        t = mkEnv({ rebuild: async () => { throw new Error('Không tải được thư viện OCR (cần kết nối mạng lần đầu)'); } }); out = await t.h.run(buf, null);
        ok(out === buf && /thư viện OCR/.test(t.h.it.ocrErr) && !t.h.it.ocr, pre + ': OCR lỗi -> giữ file gốc, ghi lỗi để báo cáo');
        t = mkEnv({ rebuild: async () => { const e = new Error('cancel'); e.cancel = true; throw e; } });
        let thrown = null; try { await t.h.run(buf, null); } catch (e) { thrown = e; }
        ok(thrown && thrown.cancel && !t.h.it.ocrErr, pre + ': người dùng hủy -> ném lại lỗi hủy, không nuốt');
        if (pre === 'w2x') {
            t = mkEnv({ mode: 'image' }); out = await t.h.run(buf, null);
            ok(t.env.calls.length === 0 && out === buf, 'w2x: chế độ "Giống PDF gốc" (ảnh từng trang) không OCR');
        }
    }

    console.log('\nXong.');
    done();
})();

// ===================== OCR dựng lại trang scan -> PDF chữ thật (dùng cho PDF → Word / Excel) =====================
// Vấn đề cũ: trang scan chỉ có ảnh nên pdf2docx / PyMuPDF chỉ xuất ra hình. Module này:
//   1) vẽ trang ra ảnh, làm thẳng trang nghiêng, tìm đường kẻ bảng (ngang/dọc) rồi xóa chúng khỏi ảnh trước khi OCR;
//   2) nhận dạng chữ bằng Tesseract (PSM 3, tự thử lại PSM 11 khi đọc kém — cùng quy tắc với tab OCR);
//   3) tách dòng chữ theo đường kẻ dọc / khoảng trống lớn để mỗi ô bảng là một đoạn chữ riêng;
//   4) dựng lại trang bằng chữ THẬT (font Unicode nhúng) + đường kẻ vector đúng vị trí, thay cho trang ảnh.
// File PDF dựng lại được đưa vào bộ chuyển Word/Excel như một PDF số hóa bình thường, nên bảng/đoạn văn/font
// đều đi qua đúng đường xử lý sẵn có. Các hàm xử lý thuần (không cần trình duyệt) nằm trong PDFOcrRebuild._t để kiểm thử.
(function (global) {
    'use strict';

    // ---------- Hằng số ----------
    const MIN_CONF = 35;                 // bỏ từ có độ tin cậy thấp hơn (rác từ nền vân / con dấu)
    const GAP_FACTOR = 2.2;              // khoảng trống > 2,2 lần chiều cao chữ => ngắt thành đoạn riêng (cột khác)
    const RETRY_BELOW = 150, PSM_AUTO = '3', PSM_SPARSE = '11';   // cùng quy tắc với tab OCR (50-d.js)
    const MAX_SKEW = 6, MIN_SKEW = 0.3;  // chỉ làm thẳng khi lệch trong khoảng 0,3°–6°
    const MAX_PIXELS = 30e6;             // trần số điểm ảnh của một trang khi vẽ (≈ A4 ở 600 dpi)

    // ---------- Ảnh: xám, nhị phân hóa cục bộ ----------
    function toGray(rgba, w, h) {
        const g = new Uint8Array(w * h);
        for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000 | 0;
        return g;
    }

    // Điểm "đen" = tối hơn trung bình cục bộ 15% và đủ tối tuyệt đối. Dùng ảnh tích phân nên nhanh và chịu được nền không đều.
    function binarize(gray, w, h) {
        const r = Math.max(8, Math.round(Math.min(w, h) / 40));
        const W = w + 1;
        const ii = (w * h * 255 < 4.2e9) ? new Uint32Array(W * (h + 1)) : new Float64Array(W * (h + 1));
        for (let y = 0; y < h; y++) {
            let row = 0;
            for (let x = 0; x < w; x++) {
                row += gray[y * w + x];
                ii[(y + 1) * W + x + 1] = ii[y * W + x + 1] + row;
            }
        }
        const bin = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
            for (let x = 0; x < w; x++) {
                const g = gray[y * w + x];
                if (g >= 170) continue;
                const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
                const area = (x1 - x0) * (y1 - y0);
                const sum = ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0];
                if (g * area < sum * 0.85) bin[y * w + x] = 1;
            }
        }
        return bin;
    }

    // Kéo giãn tương phản khi ảnh thật sự thiếu tương phản (giống ocrPreprocess của tab OCR); sửa trực tiếp trên RGBA
    function stretchContrast(rgba, w, h) {
        const hist = new Uint32Array(256), n = w * h;
        for (let i = 0; i < rgba.length; i += 4) hist[(rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000 | 0]++;
        let acc = 0, lo = 0, hi = 255;
        for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.01) { lo = v; break; } }
        acc = 0;
        for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.01) { hi = v; break; } }
        if (!(hi - lo > 40 && (hi - lo < 200 || lo > 20 || hi < 235))) return false;
        const k = 255 / (hi - lo);
        for (let i = 0; i < rgba.length; i += 4) {
            let g = ((rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000 - lo) * k;
            g = g < 0 ? 0 : (g > 255 ? 255 : g);
            rgba[i] = rgba[i + 1] = rgba[i + 2] = g;
        }
        return true;
    }

    // ---------- Độ nghiêng ----------
    // Tìm góc a (độ) sao cho hình chiếu theo hàng của các điểm đen sau khi "kéo xiên" y' = y + x·tan(a) là nhọn nhất.
    // a > 0: dòng chữ dốc lên về bên phải (cần xoay theo chiều kim đồng hồ a độ để thẳng lại) — xem rotateRGBA.
    function estimateSkew(bin, w, h) {
        const f = Math.max(1, Math.round(Math.max(w, h) / 1000));
        const xs = [], ys = [];
        for (let by = 0; by < h; by += f) {
            for (let bx = 0; bx < w; bx += f) {
                let dark = 0;
                const ye = Math.min(h, by + f), xe = Math.min(w, bx + f);
                for (let y = by; y < ye && !dark; y++) for (let x = bx; x < xe; x++) if (bin[y * w + x]) { dark = 1; break; }
                if (dark) { xs.push(bx / f); ys.push(by / f); }
            }
        }
        const n = xs.length, W = Math.ceil(w / f), H = Math.ceil(h / f);
        if (n < 400) return { angle: 0, gain: 1, n: n };
        const score = a => {
            const t = Math.tan(a * Math.PI / 180), off = Math.ceil(Math.abs(t) * W) + 1;
            const hist = new Uint32Array(H + 2 * off + 2);
            for (let i = 0; i < n; i++) hist[Math.round(ys[i] + xs[i] * t) + off]++;
            let s = 0;
            for (let i = 0; i < hist.length; i++) s += hist[i] * hist[i];
            return s;
        };
        const s0 = score(0);
        let best = 0, bs = s0;
        for (let a = -MAX_SKEW; a <= MAX_SKEW + 1e-9; a += 0.5) { const s = score(a); if (s > bs) { bs = s; best = a; } }
        const c = best;
        for (let a = c - 0.5; a <= c + 0.5 + 1e-9; a += 0.1) { const s = score(a); if (s > bs) { bs = s; best = a; } }
        return { angle: Math.round(best * 100) / 100, gain: s0 ? bs / s0 : 1, n: n };
    }

    // Xoay ảnh RGBA a độ (cùng quy ước với estimateSkew: xoay theo chiều kim đồng hồ khi nhìn màn hình), nền trắng, nội suy song tuyến
    function rotateRGBA(src, w, h, deg) {
        const out = new Uint8ClampedArray(src.length);
        out.fill(255);
        const a = deg * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
        const cx = (w - 1) / 2, cy = (h - 1) / 2;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const dx = x - cx, dy = y - cy;
                const sx = dx * cs + dy * sn + cx, sy = -dx * sn + dy * cs + cy;
                if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) continue;
                const x0 = sx | 0, y0 = sy | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
                const fx = sx - x0, fy = sy - y0;
                const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
                const o = (y * w + x) * 4;
                for (let c = 0; c < 3; c++) {
                    out[o + c] = (src[i00 + c] * (1 - fx) + src[i10 + c] * fx) * (1 - fy) + (src[i01 + c] * (1 - fx) + src[i11 + c] * fx) * fy;
                }
                out[o + 3] = 255;
            }
        }
        return out;
    }

    // ---------- Đường kẻ bảng ----------
    // Tìm các đoạn điểm đen liên tục (cho phép đứt quãng nhỏ <= gap) dài >= minLen theo hàng (vertical=false) hoặc cột (vertical=true)
    function findRuns(bin, w, h, vertical, minLen, gap) {
        const out = [];
        const outer = vertical ? w : h, inner = vertical ? h : w;
        for (let o = 0; o < outer; o++) {
            let start = -1, last = -1;
            for (let i = 0; i < inner; i++) {
                const v = vertical ? bin[i * w + o] : bin[o * w + i];
                if (v) { if (start < 0) start = i; last = i; }
                else if (start >= 0 && i - last > gap) {
                    if (last - start + 1 >= minLen) out.push([o, start, last]);
                    start = -1;
                }
            }
            if (start >= 0 && last - start + 1 >= minLen) out.push([o, start, last]);
        }
        return out;
    }

    // Gộp các hàng/cột liền kề thành một nét; bỏ nét quá dày (mảng đen đặc, không phải đường kẻ)
    function mergeRuns(runs, maxThick) {
        const done = [];
        let open = [];
        for (const [o, s, e] of runs) {
            if (open.length) {
                const keep = [];
                for (const g of open) (g.last >= o - 1 ? keep : done).push(g);
                open = keep;
            }
            let hit = null;
            for (const g of open) {
                const ov = Math.min(e, g.e) - Math.max(s, g.s) + 1;
                if (ov >= 0.5 * Math.min(e - s + 1, g.e - g.s + 1)) { hit = g; break; }
            }
            if (hit) { hit.s = Math.min(hit.s, s); hit.e = Math.max(hit.e, e); hit.last = o; }
            else open.push({ first: o, last: o, s: s, e: e });
        }
        open.forEach(g => done.push(g));
        return done.filter(g => g.last - g.first + 1 <= maxThick)
            .map(g => ({ pos: (g.first + g.last) / 2, t: g.last - g.first + 1, s: g.s, e: g.e }));
    }

    // Trả về { h: [{pos: y, s: x0, e: x1, t}], v: [{pos: x, s: y0, e: y1, t}] } theo điểm ảnh. dpi dùng để chỉnh ngưỡng.
    function detectRules(bin, w, h, dpi) {
        const short = Math.min(w, h);
        const minLen = Math.max(40, Math.round(short * 0.05));
        const gap = Math.max(2, Math.round((dpi || 200) / 80));
        const maxThick = Math.max(8, Math.round(short * 0.006));
        const hs = mergeRuns(findRuns(bin, w, h, false, minLen, gap), maxThick);
        const vs = mergeRuns(findRuns(bin, w, h, true, minLen, gap), maxThick);
        // bỏ khung viền sát mép trang (viền scan / khung giấy chứng nhận): nếu giữ sẽ thành "bảng 1 ô" bao cả trang
        const edgeH = h * 0.03, edgeW = w * 0.03;
        const H = hs.filter(r => !((r.pos < edgeH || r.pos > h - edgeH) && r.e - r.s >= 0.85 * w));
        const V = vs.filter(r => !((r.pos < edgeW || r.pos > w - edgeW) && r.e - r.s >= 0.85 * h));
        return { h: H, v: V };
    }

    // Xóa nét đường kẻ khỏi ảnh RGBA (chỉ những điểm đang là "đen") để Tesseract không đọc đường kẻ thành chữ
    function eraseRules(rgba, bin, w, h, rules) {
        const paint = (x, y) => { const i = y * w + x; if (bin[i]) { const o = i * 4; rgba[o] = rgba[o + 1] = rgba[o + 2] = 255; } };
        rules.h.forEach(r => {
            const y0 = Math.max(0, Math.floor(r.pos - r.t / 2) - 1), y1 = Math.min(h - 1, Math.ceil(r.pos + r.t / 2) + 1);
            for (let y = y0; y <= y1; y++) for (let x = r.s; x <= r.e; x++) paint(x, y);
        });
        rules.v.forEach(r => {
            const x0 = Math.max(0, Math.floor(r.pos - r.t / 2) - 1), x1 = Math.min(w - 1, Math.ceil(r.pos + r.t / 2) + 1);
            for (let x = x0; x <= x1; x++) for (let y = r.s; y <= r.e; y++) paint(x, y);
        });
    }

    // ---------- Kết quả OCR -> đoạn chữ ----------
    function confidentWords(res) {
        let n = 0;
        const blocks = (res && res.data && res.data.blocks) || [];
        blocks.forEach(b => (b.paragraphs || []).forEach(pa => (pa.lines || []).forEach(ln => (ln.words || []).forEach(wd => {
            if ((wd.confidence || 0) >= 70 && ((wd.text || '').trim().length >= 2)) n++;
        }))));
        return n;
    }
    const needsRetry = n1 => n1 < RETRY_BELOW;
    const retryIsBetter = (n1, n2) => n2 >= n1 * 1.3 && n2 - n1 >= 10;

    // Bỏ ký tự rác sinh ra từ đường kẻ (|, _, ----) mà OCR thường đọc nhầm
    function cleanToken(t) {
        t = (t || '').replace(/\s+/g, ' ').trim();
        if (!t) return '';
        if (/^[|¦_\[\]{}]+$/.test(t)) return '';
        if (/^[-=~]{3,}$/.test(t)) return '';
        return t;
    }

    // Tách một dòng (danh sách từ đã sắp theo x) thành các đoạn: ngắt khi có đường kẻ dọc nằm giữa hai từ hoặc khoảng trống lớn
    function segmentLine(words, vx, gapFactor) {
        if (!words.length) return [];
        const hs = words.map(w => w.y1 - w.y0).sort((a, b) => a - b);
        const med = hs[hs.length >> 1] || 10;
        const gf = gapFactor || GAP_FACTOR;
        const segs = [];
        let cur = null;
        for (const w of words) {
            if (cur) {
                const gap = w.x0 - cur.x1;
                const cut = gap > gf * med || (vx || []).some(x => x > cur.x1 - 2 && x < w.x0 + 2);
                if (!cut) {
                    cur.words.push(w);
                    cur.x1 = Math.max(cur.x1, w.x1); cur.y0 = Math.min(cur.y0, w.y0); cur.y1 = Math.max(cur.y1, w.y1);
                    continue;
                }
                segs.push(cur);
            }
            cur = { words: [w], x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 };
        }
        if (cur) segs.push(cur);
        segs.forEach(s => { s.text = s.words.map(w => w.t).join(' '); });
        return segs;
    }

    // Đường cơ sở (baseline) tại hoành độ x theo dữ liệu Tesseract; không có thì ước lượng từ đáy khung chữ
    function baselineAt(bl, x, y1, hpx) {
        if (bl && bl.has_baseline !== false && isFinite(bl.x0) && isFinite(bl.x1) && bl.x1 !== bl.x0) {
            return bl.y0 + (bl.y1 - bl.y0) * ((x - bl.x0) / (bl.x1 - bl.x0));
        }
        return y1 - hpx * 0.2;
    }

    // Từ kết quả recognize -> { segs: [{text,x0,y0,x1,y1,base}], words, conf, dropped }
    function extractSegments(res, rules) {
        const vx = rules && rules.v ? rules.v.map(r => r.pos) : [];
        const lines = [];
        let dropped = 0, kept = 0, confSum = 0;
        const blocks = (res && res.data && res.data.blocks) || [];
        blocks.forEach(b => (b.paragraphs || []).forEach(pa => (pa.lines || []).forEach(ln => {
            const ws = [];
            (ln.words || []).forEach(wd => {
                const t = cleanToken(wd.text);
                const bb = wd.bbox;
                if (!t || !bb || bb.x1 <= bb.x0 || bb.y1 <= bb.y0) return;
                if (wd.confidence != null && wd.confidence < MIN_CONF) { dropped++; return; }
                ws.push({ t: t, x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1 });
                kept++; confSum += wd.confidence != null ? wd.confidence : 80;
            });
            ws.sort((a, b) => a.x0 - b.x0);
            segmentLine(ws, vx).forEach(s => { s.bl = ln.baseline; lines.push(s); });
        })));
        lines.forEach(s => { s.base = baselineAt(s.bl, s.x0, s.y1, s.y1 - s.y0); delete s.bl; delete s.words; });
        lines.sort((a, b) => (a.base - b.base) || (a.x0 - b.x0));
        return { segs: lines, words: kept, conf: kept ? confSum / kept : 0, dropped: dropped };
    }

    // ---------- Dựng PDF ----------
    // pages: [{ index, wPt, hPt, scale, segs, rules }] (toạ độ segs/rules là điểm ảnh; scale = điểm ảnh / pt)
    // Trang không nằm trong danh sách được sao chép nguyên vẹn; trang scan được thay bằng trang chữ thật (ảnh scan bị bỏ).
    async function buildPdf(PDFLib, fontkit, srcBytes, fontBytes, pages) {
        const L = PDFLib;
        const src = await L.PDFDocument.load(srcBytes, { updateMetadata: false });
        const total = src.getPageCount();
        const byIdx = new Map(pages.map(p => [p.index, p]));
        const keep = [];
        for (let i = 0; i < total; i++) if (!byIdx.has(i)) keep.push(i);
        const doc = await L.PDFDocument.create();
        doc.registerFontkit(fontkit);
        const font = await doc.embedFont(fontBytes, { subset: true });
        let cset = null;
        try { cset = new Set(font.getCharacterSet()); } catch (e) { cset = null; }
        const safe = s => { if (!cset) return s; let o = ''; for (const ch of s) { const cp = ch.codePointAt(0); if (cp === 32 || cset.has(cp)) o += ch; } return o; };
        const copied = keep.length ? await doc.copyPages(src, keep) : [];
        let ci = 0;
        for (let i = 0; i < total; i++) {
            const pg = byIdx.get(i);
            if (!pg) { doc.addPage(copied[ci++]); continue; }
            const page = doc.addPage([pg.wPt, pg.hPt]);
            const sc = pg.scale;
            const black = L.rgb(0, 0, 0);
            // đường kẻ trước, chữ sau (cho bộ trích bảng thấy rõ khung)
            const rl = pg.rules || { h: [], v: [] };
            rl.h.forEach(r => page.drawLine({ start: { x: r.s / sc, y: pg.hPt - r.pos / sc }, end: { x: r.e / sc, y: pg.hPt - r.pos / sc }, thickness: Math.max(0.5, Math.min(1.5, r.t / sc)), color: black }));
            rl.v.forEach(r => page.drawLine({ start: { x: r.pos / sc, y: pg.hPt - r.s / sc }, end: { x: r.pos / sc, y: pg.hPt - r.e / sc }, thickness: Math.max(0.5, Math.min(1.5, r.t / sc)), color: black }));
            for (const s of pg.segs) {
                const t = safe(s.text);
                if (!t.trim()) continue;
                const hPt = (s.y1 - s.y0) / sc, wPt = (s.x1 - s.x0) / sc;
                const w1 = font.widthOfTextAtSize(t, 1);
                if (!(w1 > 0) || !(hPt > 0) || !(wPt > 0)) continue;
                // cỡ chữ: ưu tiên khớp chiều rộng nhưng giới hạn theo chiều cao dòng; phần lệch bù bằng giãn cách ký tự (tối đa 12% cỡ chữ)
                let size = wPt / w1;
                const lo = hPt * 0.55, hi = hPt * 0.95;
                size = Math.max(lo, Math.min(hi, size));
                let cs = 0;
                const nch = Array.from(t).length;
                if (nch > 1) {
                    cs = (wPt - w1 * size) / (nch - 1);
                    const lim = 0.12 * size;
                    cs = Math.max(-lim, Math.min(lim, cs));
                }
                const x = s.x0 / sc, y = pg.hPt - s.base / sc;
                page.pushOperators(L.pushGraphicsState(), L.setCharacterSpacing(cs));
                page.drawText(t, { x: x, y: y, size: size, font: font, color: black });
                page.pushOperators(L.popGraphicsState());
            }
        }
        return await doc.save();
    }

    // ---------- Phần cần trình duyệt: vẽ trang, chạy Tesseract ----------
    let tessWorker = null, tessLang = '', idleTimer = null;
    const cancelErr = () => (global.PDFJob && global.PDFJob.cancelError) ? global.PDFJob.cancelError() : new Error('Đã hủy');
    const isCancel = e => (global.PDFJob && global.PDFJob.isCancel) ? global.PDFJob.isCancel(e) : false;

    function release() {
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
        const w = tessWorker; tessWorker = null; tessLang = '';
        if (w) { try { const r = w.terminate(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }
    }
    function armIdle() {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(release, 2 * 60 * 1000);          // bộ OCR chiếm nhiều RAM: tự giải phóng sau 2 phút
    }
    function loadScriptOnce(url, msg) {
        return new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = url; s.onload = resolve;
            s.onerror = () => { s.remove(); reject(new Error(msg)); };
            document.head.appendChild(s);
        });
    }
    async function ensureWorker(lang, onStatus) {
        if (typeof global.Tesseract === 'undefined') await loadScriptOnce('vendor/tesseract.min.js', 'Không tải được thư viện OCR (cần kết nối mạng lần đầu)');
        if (tessWorker && tessLang === lang) return tessWorker;
        release();
        tessWorker = await global.Tesseract.createWorker(lang.split('+'), 1, {
            logger: m => { if (onStatus && m.status && m.status.indexOf('loading') === 0) onStatus('Đang tải dữ liệu nhận dạng (' + m.status.replace('loading ', '') + ')...'); }
        });
        tessLang = lang;
        return tessWorker;
    }
    // Chờ một promise nhưng thoát ngay khi người dùng hủy (kiểm tra mỗi 250 ms), đồng thời dừng hẳn bộ OCR
    function cancellable(promise, o) {
        if (!o || !o.isCancelled) return promise;
        let timer;
        const gate = new Promise((_, rej) => { timer = setInterval(() => { if (o.isCancelled()) { clearInterval(timer); release(); rej(cancelErr()); } }, 250); });
        return Promise.race([promise, gate]).finally(() => clearInterval(timer));
    }

    async function recognizeWithRetry(wk, cv, o) {
        await wk.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: String(o.dpi), tessedit_pageseg_mode: PSM_AUTO });
        let res = await cancellable(wk.recognize(cv, {}, { text: true, blocks: true }), o);
        try {
            const n1 = confidentWords(res);
            if (needsRetry(n1)) {
                let res2 = null;
                try {
                    await wk.setParameters({ tessedit_pageseg_mode: PSM_SPARSE });
                    res2 = await cancellable(wk.recognize(cv, {}, { text: true, blocks: true }), o);
                } finally { try { await wk.setParameters({ tessedit_pageseg_mode: PSM_AUTO }); } catch (e) {} }
                if (res2 && retryIsBetter(n1, confidentWords(res2))) res = res2;
            }
        } catch (e) {
            if (isCancel(e)) throw e;
            console.warn('OCR lượt 2 bị bỏ qua:', e);
        }
        return res;
    }

    // Chạy OCR các trang pageIdx (đánh số từ 0) và dựng lại PDF.
    // o: { lang, dpi, deskew, rules, isCancelled, onStatus }
    // Trả về { bytes: Uint8Array, stats: [{ page, words, conf, dropped, skew, hRules, vRules, low }] }
    async function rebuild(srcBytes, pageIdx, o) {
        o = Object.assign({ lang: 'vie+eng', dpi: 200, deskew: true, rules: true }, o || {});
        const say = m => { try { if (o.onStatus) o.onStatus(m); } catch (e) {} };
        if (!global.pdfjsLib) throw new Error('Thiếu thư viện đọc PDF (pdf.js).');
        say('Đang chuẩn bị bộ OCR...');
        if (global.PDFLazy && global.PDFLazy.fontkit) await global.PDFLazy.fontkit();
        const wk = await cancellable(ensureWorker(o.lang, say), o);
        const fontBytes = await global.getUnicodeFontBytes('regular');
        const doc = await global.pdfjsLib.getDocument({ data: new Uint8Array(srcBytes) }).promise;
        const pages = [], stats = [];
        try {
            for (let k = 0; k < pageIdx.length; k++) {
                if (o.isCancelled && o.isCancelled()) throw cancelErr();
                const pi = pageIdx[k];
                say('OCR trang ' + (pi + 1) + ' (' + (k + 1) + '/' + pageIdx.length + ')...');
                const page = await doc.getPage(pi + 1);
                const vp1 = page.getViewport({ scale: 1 });
                const scale = Math.min(o.dpi / 72, Math.sqrt(MAX_PIXELS / (vp1.width * vp1.height)));
                const vp = page.getViewport({ scale: scale });
                const W = Math.ceil(vp.width), H = Math.ceil(vp.height);
                const cv = document.createElement('canvas');
                cv.width = W; cv.height = H;
                const c = cv.getContext('2d', { willReadFrequently: true });
                c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
                await page.render({ canvasContext: c, viewport: vp }).promise;
                const img = c.getImageData(0, 0, W, H);
                let data = img.data;
                stretchContrast(data, W, H);
                let bin = binarize(toGray(data, W, H), W, H);
                let skew = 0;
                if (o.deskew) {
                    const sk = estimateSkew(bin, W, H);
                    if (Math.abs(sk.angle) >= MIN_SKEW && Math.abs(sk.angle) <= MAX_SKEW && sk.gain > 1.03) {
                        skew = sk.angle;
                        data = rotateRGBA(data, W, H, skew);
                        bin = binarize(toGray(data, W, H), W, H);
                    }
                }
                const rules = o.rules ? detectRules(bin, W, H, o.dpi) : { h: [], v: [] };
                if (rules.h.length + rules.v.length) eraseRules(data, bin, W, H, rules);
                bin = null;
                c.putImageData(new ImageData(data, W, H), 0, 0);
                const res = await recognizeWithRetry(wk, cv, Object.assign({}, o, { dpi: Math.round(scale * 72) }));
                cv.width = cv.height = 1;
                const ex = extractSegments(res, rules);
                pages.push({ index: pi, wPt: vp1.width, hPt: vp1.height, scale: W / vp1.width, segs: ex.segs, rules: rules });
                stats.push({ page: pi + 1, words: ex.words, conf: Math.round(ex.conf), dropped: ex.dropped, skew: skew, hRules: rules.h.length, vRules: rules.v.length, low: ex.words < 5 || ex.conf < 60 });
                page.cleanup();
                await new Promise(r => setTimeout(r, 0));
            }
        } finally {
            try { doc.destroy(); } catch (e) {}
            armIdle();
        }
        say('Đang dựng lại trang bằng chữ thật...');
        const bytes = await buildPdf(global.PDFLib, global.fontkit, new Uint8Array(srcBytes), fontBytes, pages);
        return { bytes: new Uint8Array(bytes), stats: stats };
    }

    global.PDFOcrRebuild = {
        rebuild: rebuild,
        release: release,
        _t: {
            toGray, binarize, stretchContrast, estimateSkew, rotateRGBA, findRuns, mergeRuns, detectRules, eraseRules,
            confidentWords, needsRetry, retryIsBetter, cleanToken, segmentLine, baselineAt, extractSegments, buildPdf,
            GAP_FACTOR, MIN_CONF
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);

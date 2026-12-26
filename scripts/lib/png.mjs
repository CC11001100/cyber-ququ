// PNG 解码（只支持 8bit、非隔行的 RGB/RGBA）。给截图类检查共用。
//
// 为什么自己写而不引第三方：项目要求零外部依赖地做像素级回归（snapshot-check
// 要逐像素比对、check-eye 要统计亮度分位），而 pngjs 之类会把依赖面扩大到
// 一个只为读 900×900 图的解码器。这里只覆盖 Playwright 截图会产出的那几种
// PNG（colorType 0/2/4/6，depth 8，非隔行），其余直接报错而不是猜。
import zlib from 'node:zlib';

/** 读出 PNG 像素，返回 {w, h, data}（data 为 RGBA，每像素 4 字节）。 */
export function readPng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let p = 8;
  let w = 0;
  let h = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`不支持的 PNG（depth=${bitDepth} interlace=${interlace}）`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`不支持的 colorType=${colorType}`);

  // 用 zlib 解压再逐行反滤（PNG 的 5 种滤波器）
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v = line[i];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += Math.floor((a + b) / 2);
      else if (ft === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const si = x * channels;
      const di = (y * w + x) * 4;
      out[di] = cur[si];
      out[di + 1] = channels >= 3 ? cur[si + 1] : cur[si];
      out[di + 2] = channels >= 3 ? cur[si + 2] : cur[si];
      out[di + 3] = channels === 4 ? cur[si + 3] : 255;
    }
    prev = cur;
  }
  return { w, h, data: out };
}

/** 差异像素比例（RGB 任一通道不同即计入）。 */
export function diffRatioOf(a, b) {
  if (a.w !== b.w || a.h !== b.h) return 1;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) n++;
  }
  return n / (a.w * a.h);
}

/** 像素亮度（Rec.709 权重，直接在 sRGB 8bit 值上算 —— 只做相对比较用）。 */
export function lumAt(img, index) {
  const o = index * 4;
  return 0.2126 * img.data[o] + 0.7152 * img.data[o + 1] + 0.0722 * img.data[o + 2];
}

/** 分位数（q∈[0,1]）。空数组返回 NaN，调用方自己判。 */
export function quantile(sorted, q) {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * q)))];
}

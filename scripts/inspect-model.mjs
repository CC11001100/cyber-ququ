// 模型检视：用 headless Chromium 打开 /__insp（真实 Three.js 材质），按视角截图。
// 用法：npm start 另开一个终端后运行
//   node scripts/inspect-model.mjs [模型URL] [输出前缀]
import { chromium } from 'playwright';

const model = process.argv[2] || '/assets/models/cricket_tiger.glb';
const outPrefix = process.argv[3] || '/tmp/ququ-model';
const base = process.env.INSPECT_BASE || 'http://127.0.0.1:8787';
const views = ['iso', 'side', 'top', 'front', 'head'];

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

let tris = null;
let size = null;
for (const v of views) {
  await page.goto(`${base}/__insp?model=${encodeURIComponent(model)}&view=${v}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready, null, { timeout: 20000 });
  if (!tris) {
    tris = await page.evaluate(() => window.__tris);
    size = await page.evaluate(() => window.__size);
  }
  await page.screenshot({ path: `${outPrefix}-${v}.png` });
}
console.log(`模型：${model}`);
console.log(`三角面 ${tris}，包围盒尺寸(米) ${JSON.stringify(size?.map((v) => +v.toFixed(4)))}`);
console.log(`截图：${views.map((v) => `${outPrefix}-${v}.png`).join(' ')}`);
if (errors.length) {
  console.log('页面错误：', errors.join(' | '));
  process.exitCode = 1;
}
await browser.close();

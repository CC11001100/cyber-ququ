// 供 CI/自检：用 Playwright 打开页面截图（headless Chromium + SwiftShader）
// 用法： node scripts/render.js <输出目录>
import { chromium } from 'playwright';
const out = process.argv[2] || '/tmp';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://127.0.0.1:8787/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1600);
await page.screenshot({ path: `${out}/ququ-splash.png` });
await page.click('#startApi');
await page.waitForTimeout(2200);
await page.screenshot({ path: `${out}/ququ-fight.png` });
await page.keyboard.press('KeyT');
await page.waitForTimeout(800);
await page.keyboard.down('KeyW');
await page.keyboard.press('Digit2');
await page.waitForTimeout(700);
await page.keyboard.up('KeyW');
await page.screenshot({ path: `${out}/ququ-play.png` });
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(900);
await page.screenshot({ path: `${out}/ququ-mobile.png` });
console.log(errors.length ? `页面错误：\n${errors.join('\n')}` : '页面无错误');
await browser.close();
process.exit(errors.length ? 1 : 0);

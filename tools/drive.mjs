// Drive Kestrel in a Chrome profile that has Gemini Nano, for end-to-end checks and screenshots.
// Usage: node tools/drive.mjs <url> <outDir> [sweepSeconds] [mode]
//   mode: sweep (default) | bench | shot
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const url = process.argv[2] ?? 'http://localhost:5181/';
const out = process.argv[3] ?? '/tmp/kestrel-shots';
const secs = Number(process.argv[4] ?? 90);
const mode = process.argv[5] ?? 'sweep';
fs.mkdirSync(out, { recursive: true });
const profile = path.join(os.homedir(), '.veil-chrome-profile');
const browser = await puppeteer.launch({ protocolTimeout: 0,
  executablePath: '/usr/bin/google-chrome', headless: false, userDataDir: profile, defaultViewport: null, ignoreDefaultArgs: true,
  args: ['--no-first-run', '--no-default-browser-check', '--window-size=1680,1050', `--user-data-dir=${profile}`, 'about:blank'],
});
const [page] = await browser.pages();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
page.on('console', (m) => { if (['error', 'warn'].includes(m.type())) log('console.' + m.type(), m.text().slice(0, 240)); });
page.on('pageerror', (e) => log('pageerror', e.message.slice(0, 240)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = () => page.evaluate(() => document.body.innerText);
const click = (label) => page.evaluate((l) => { const b = [...document.querySelectorAll('button,a')].find((x) => x.textContent.trim().startsWith(l) && !x.disabled); b?.click(); return Boolean(b); }, label);
const shot = async (n) => { await page.screenshot({ path: path.join(out, n) }); log('shot', n); };

await page.goto(url, { waitUntil: 'networkidle2' });
for (let i = 0; i < 60 && !/Begin sweep|Run benchmark/.test(await text()); i++) await sleep(1000);
log('nano pill:', (await text()).match(/Gemini Nano ready|not on this browser|Enable Gemini Nano/)?.[0]);
await shot('00-loaded.png');
if (mode === 'shot') { await browser.close(); process.exit(0); }
if (mode === 'bench') {
  for (let i = 0; i < 120 && !(await page.evaluate(() => [...document.querySelectorAll("button")].some((b) => /Run benchmark/.test(b.textContent) && !b.disabled))); i++) await sleep(1000);
  await click("Run benchmark");
  for (let i = 0; i < secs && !/People found/i.test(await text()); i++) {
    await sleep(1000);
    if (i % 30 === 0) log('bench:', await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.className.includes('hot'))?.textContent));
  }
  await sleep(1500);
  await shot('bench.png');
  log(await page.evaluate(() => localStorage.getItem('kestrel.bench.v1')));
  log((await text()).slice(0, 1800));
  await browser.close();
  process.exit(0);
}
log('begin sweep:', await click('Begin sweep'));
const t0 = Date.now();
let n = 1;
while (Date.now() - t0 < secs * 1000) {
  await sleep(15000);
  const t = await text();
  log('progress:', t.match(/Nano \d+\/\d+[^\n]*/)?.[0], '| candidates:', t.match(/(\d+) candidates/)?.[1]);
  await shot(`${String(n++).padStart(2, '0')}-sweep.png`);
  if (/Sweep complete/.test(t)) break;
}
log((await page.evaluate(() => document.querySelector('.radio')?.innerText ?? '')).slice(-2500));
await browser.close();

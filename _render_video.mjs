// 逐帧渲染 anim-slots.html -> 图片序列（headless Chrome + CDP，无第三方依赖）
// 用法:
//   node _render_video.mjs --out <dir> --fps 24 --start 0 --end 84
//   node _render_video.mjs --out <dir> --stills 2,20,42,52,60,68,80
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
}
const here = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(here, 'anim-slots.html');
const outDir = arg('out', path.join(os.tmpdir(), 'irnps-anim'));
const fps = parseFloat(arg('fps', '24'));
const start = parseFloat(arg('start', '0'));
const end = parseFloat(arg('end', '84'));
const W = parseInt(arg('width', '1920'), 10);
const H = parseInt(arg('height', '1080'), 10);
const stills = arg('stills', '');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = parseInt(arg('port', '9333'), 10);

fs.mkdirSync(outDir, { recursive: true });

const userDir = path.join(os.tmpdir(), 'irnps-chrome-' + Date.now());
const pageUrl = pathToFileURL(HTML).href + '?capture=1';
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + userDir,
  '--window-size=' + W + ',' + H,
  '--force-device-scale-factor=1',
  '--hide-scrollbars',
  '--disable-extensions',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  pageUrl
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      const list = await r.json();
      const page = list.find(t => t.type === 'page' && t.url && t.url.includes('anim-slots')) || list.find(t => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  throw new Error('chrome devtools endpoint not ready');
}

let ws;
async function main() {
  const wsUrl = await getWsUrl();
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = (e) => rej(new Error('ws open failed')); });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

  // wait for animation source ready
  let ready = false;
  for (let i = 0; i < 80; i++) {
    const r = await send('Runtime.evaluate', { expression: '!!window.__ready', returnByValue: true });
    if (r.result && r.result.value === true) { ready = true; break; }
    await sleep(200);
  }
  if (!ready) throw new Error('page not ready');

  async function capture(file, fmt) {
    const shot = await send('Page.captureScreenshot', {
      format: fmt === 'png' ? 'png' : 'jpeg',
      quality: fmt === 'png' ? undefined : 90,
      fromSurface: true,
      captureBeyondViewport: false
    });
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  }

  if (stills) {
    const times = stills.split(',').map(s => parseFloat(s.trim())).filter(n => !isNaN(n));
    for (const t of times) {
      await send('Runtime.evaluate', { expression: 'renderAt(' + t + ')', returnByValue: true });
      await sleep(30);
      const f = path.join(outDir, 'still_' + String(t).replace('.', '_') + '.png');
      await capture(f, 'png');
      console.log('still', t, '->', f);
    }
  } else {
    const n0 = Math.round(start * fps);
    const n1 = Math.round(end * fps);
    const t0 = Date.now();
    for (let n = n0; n < n1; n++) {
      const t = n / fps;
      await send('Runtime.evaluate', { expression: 'renderAt(' + t + ')', returnByValue: true });
      const f = path.join(outDir, 'f_' + String(n).padStart(5, '0') + '.jpg');
      await capture(f, 'jpeg');
      if ((n - n0) % 100 === 0) {
        const el = ((Date.now() - t0) / 1000).toFixed(1);
        console.log('frame', n, '/', n1, 't=' + t.toFixed(2), 'elapsed', el + 's');
      }
    }
    console.log('done frames', n1 - n0, 'in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
  }
}

main().catch(e => { console.error('ERROR', e); process.exitCode = 1; }).finally(() => {
  try { if (ws) ws.close(); } catch (e) {}
  try { chrome.kill(); } catch (e) {}
  setTimeout(() => { try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) {} }, 500);
});

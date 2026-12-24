import { spawn } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=9269', '--window-size=1440,900', 'about:blank'],
  { stdio: 'ignore', detached: true }
);
const ROOT = 'C:\\hermes\\Workspace\\Waken World\\engine\\FRONTEND\\untitled-dec-13-2026-7-12-42-pm';
const errors = [];
const R = {};
try {
  let tab = null;
  for (let i = 0; i < 30 && !tab; i++) {
    try { const res = await fetch('http://127.0.0.1:9269/json/new?http://127.0.0.1:3000', { method: 'PUT' }); tab = await res.json(); }
    catch { await sleep(500); }
  }
  if (!tab?.webSocketDebuggerUrl) throw new Error('no debug target');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0; const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (msg.params?.exceptionDetails?.exception?.description ?? '').slice(0, 130));
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') errors.push('CONSOLE ' + String(msg.params.args?.[0]?.value ?? '').slice(0, 130));
  };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }); return r.result?.result?.value; };
  const clickByText = (label) => evalJs(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(label)})); if (b) { b.click(); return true; } return false; })()`);
  const has = (label) => evalJs(`document.body.innerText.includes(${JSON.stringify(label)})`);
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); if (s.result?.data) writeFileSync(`${ROOT}\\${name}`, Buffer.from(s.result.data, 'base64')); };
  const mouse = (type, x, y, button) => send('Input.dispatchMouseEvent', { type, x, y, button: button ?? 'left', clickCount: 1 });
  const pickedBone = () => evalJs(`(document.body.innerText.match(/Bone: (\\w+) · Err/) || [])[1] ?? null`);
  const selectBone = (name, id) => evalJs(`
    (() => {
      const cands = [...document.querySelectorAll('div')].filter(d => d.textContent.includes(${JSON.stringify(name)}) && d.textContent.includes(${JSON.stringify(id)}));
      cands.sort((a, b) => a.textContent.length - b.textContent.length);
      if (cands[0]) { cands[0].click(); return true; }
      return false;
    })()
  `);
  const readRot = () => evalJs(`
    (() => {
      const asides = document.querySelectorAll('aside');
      const insp = asides[asides.length - 1];
      return insp ? [...insp.querySelectorAll('input')].slice(0, 4).map(i => i.value) : null;
    })()
  `);

  await send('Page.enable'); await send('Runtime.enable'); await sleep(4500);
  await clickByText('Animate'); await sleep(1200);
  await clickByText('Idle (subtle)'); await sleep(500);
  await clickByText('Pause'); await sleep(300);
  await clickByText('IK Target'); await sleep(500);

  const toePt = await evalJs(`
    (() => {
      const c = document.querySelector('canvas'); const ctx = c.getContext('2d');
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const pts = [];
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (Math.abs(d[i] - 253) <= 45 && Math.abs(d[i + 1] - 109) <= 45 && Math.abs(d[i + 2] - 20) <= 50) pts.push({ x, y });
      }
      if (!pts.length) return null;
      const maxY = Math.max(...pts.map(p => p.y));
      const toePts = pts.filter(p => p.y > maxY - 4).sort((a, b) => a.x - b.x);
      const r = c.getBoundingClientRect();
      return { x: r.left + toePts[0].x * (r.width / c.width), y: r.top + toePts[0].y * (r.height / c.height) };
    })()
  `);
  let footPoint = null;
  if (toePt) {
    for (const off of [20, 24, 28, 34]) {
      const px = toePt.x - 2, py = toePt.y - off;
      await mouse('mousePressed', px, py); await sleep(110);
      await mouse('mouseReleased', px, py); await sleep(220);
      if ((await pickedBone()) === 'Foot_L') { footPoint = { x: px, y: py }; break; }
    }
  }
  R.footFound = !!footPoint;
  if (footPoint) {
    await mouse('mousePressed', footPoint.x, footPoint.y); await sleep(140);
    for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', footPoint.x + i * 6, footPoint.y - i * 7); await sleep(60); }
    await mouse('mouseReleased', footPoint.x + 36, footPoint.y - 42);
    await sleep(600);
  }
  await selectBone('Thigh_L', 'bone_07'); await sleep(400);
  const thighBefore = await readRot();
  await selectBone('Knee_L', 'bone_08'); await sleep(400);
  const kneeBefore = await readRot();

  const polePt = await evalJs(`
    (() => {
      const c = document.querySelector('canvas'); const ctx = c.getContext('2d');
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const pts = [];
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (Math.abs(d[i] - 255) <= 18 && Math.abs(d[i + 1] - 137) <= 18 && Math.abs(d[i + 2] - 125) <= 18) pts.push({ x, y });
      }
      if (!pts.length) return null;
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const r = c.getBoundingClientRect();
      return { x: r.left + cx * (r.width / c.width), y: r.top + cy * (r.height / c.height), n: pts.length };
    })()
  `);
  R.polePt = polePt;
  let poleEngaged = false;
  if (polePt) {
    const beforePick = await pickedBone();
    await mouse('mousePressed', polePt.x, polePt.y); await sleep(200);
    const duringPick = await pickedBone();
    poleEngaged = duringPick === beforePick;
    for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', polePt.x - i * 12, polePt.y + i * 6); await sleep(60); }
    await mouse('mouseReleased', polePt.x - 120, polePt.y + 60);
    await sleep(700);
  }
  R.poleEngaged = poleEngaged;
  await selectBone('Thigh_L', 'bone_07'); await sleep(400);
  const thighAfter = await readRot();
  await selectBone('Knee_L', 'bone_08'); await sleep(400);
  const kneeAfter = await readRot();
  R.thighBefore = thighBefore; R.thighAfter = thighAfter;
  R.kneeBefore = kneeBefore; R.kneeAfter = kneeAfter;
  await shot('verify-pole3.png');

  // Shader wire split via verified on-path point
  await clickByText('Shaders'); await sleep(900);
  const wirePt = await evalJs(`
    (() => {
      const paths = [...document.querySelectorAll('path')];
      const svg = document.querySelector('svg');
      if (!svg) return null;
      const sr = svg.getBoundingClientRect();
      for (const p of paths) {
        const len = p.getTotalLength();
        for (const f of [0.3, 0.4, 0.5, 0.6, 0.35, 0.45]) {
          const pt = p.getPointAtLength(len * f);
          const cx = sr.left + pt.x, cy = sr.top + pt.y;
          const el = document.elementFromPoint(cx, cy);
          if (el === p) return { x: cx, y: cy, f };
        }
      }
      return null;
    })()
  `);
  R.wirePt = wirePt;
  if (wirePt) {
    await mouse('mousePressed', wirePt.x, wirePt.y, 'right'); await sleep(150);
    await mouse('mouseReleased', wirePt.x, wirePt.y, 'right'); await sleep(700);
  }
  R.wireSplit = await has('Wire split through reroute');
  await shot('verify-shaders3.png');
  R.errors = errors;
  console.log(JSON.stringify(R, null, 1).slice(0, 4000));
  ws.close();
} catch (err) {
  console.log(JSON.stringify({ error: String(err && err.message ? err.message : err), R, errors }));
} finally {
  try { process.kill(chrome.pid); } catch {}
  try { unlinkSync(new URL(import.meta.url)); } catch {}
}

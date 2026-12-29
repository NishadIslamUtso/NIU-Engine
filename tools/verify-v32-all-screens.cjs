// Comprehensive v32 19-screen Electron CDP verification & Godot-parity smoke test.
// Runs in an isolated --user-data-dir so any open user NIU Engine window stays untouched.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const cand1 = path.join(repoRoot, 'shell', 'dist-v32', 'win-unpacked', 'NIU Engine.exe');
const cand2 = path.join(repoRoot, 'shell', 'dist', 'win-unpacked', 'NIU Engine.exe');
const exePath = fs.existsSync(cand1) ? cand1 : cand2;
const outDir = path.join(repoRoot, 'build', 'v32_verify');
const profDir = path.join(outDir, 'profile');
fs.mkdirSync(profDir, { recursive: true });

const PORT = 9232;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPage(timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {}
    await sleep(300);
  }
  throw new Error('CDP timeout');
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 1;
    this.pending = new Map();
    this.curScope = 'boot';
    this.errorsByScope = {};
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const txt = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'exception';
        (this.errorsByScope[this.curScope] ||= []).push('PAGE: ' + txt);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        (this.errorsByScope[this.curScope] ||= []).push('CONSOLE: ' + txt);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'));
  }
  async clickBtn(predExpr) {
    const pt = await this.eval(`(() => {
      const fn = ${predExpr};
      const b = Array.from(document.querySelectorAll('button')).find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && !el.disabled && fn(el);
      });
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: (b.innerText || b.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 50) };
    })()`);
    if (!pt) return null;
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(40);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(280);
    return pt;
  }
  async measureFps(ms = 1400) {
    return this.eval(`new Promise((res) => {
      let n = 0; const t0 = performance.now();
      const f = () => { n++; const el = performance.now() - t0; if (el >= ${ms}) res(Math.round(n * 1000 / el)); else requestAnimationFrame(f); };
      requestAnimationFrame(f);
    })`);
  }
  close() { try { this.ws.close(); } catch {} }
}

(async () => {
  const report = { ok: false, exePath, checks: {}, errors: [], errorsByScope: {} };
  const proc = spawn(exePath, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profDir}`], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NIU_AI_RPC_PORT: '19421' },
  });
  let cdp = null;
  try {
    const page = await waitForPage(30000);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // Wait for Grand Village hydration + UAL ready
    await cdp.eval(`new Promise((res) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const info = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
        if ((info && info.ualClipsCount >= 40) || Date.now() - t0 > 26000) { clearInterval(iv); res(true); }
      }, 400);
    })`);
    await sleep(2000);

    // 1. AI Agent HTTP RPC check (on isolated port 19421)
    try {
      const h = await fetch('http://127.0.0.1:19421/health');
      const a = await fetch('http://127.0.0.1:19421/physics_audit');
      report.checks.aiRpc = { health: h.status, healthBody: await h.json(), audit: a.status, auditBody: await a.json() };
      if (h.status !== 200 || a.status !== 200) report.errors.push(`AI RPC non-200: health=${h.status} audit=${a.status}`);
    } catch (err) {
      report.checks.aiRpc = { error: String(err) };
      report.errors.push(`AI RPC unreachable: ${err}`);
    }

    // 2. Warm up shader pipeline, then measure warm 3D overview FPS + screenshot
    await sleep(2200);
    await cdp.measureFps(600);
    report.checks.overviewFps = await cdp.measureFps(1400);
    await cdp.shot('ws_3d.png');

    // 3. Terrain mode — verify ALL 8 brushes visible!
    await cdp.clickBtn(`(b) => b.textContent.trim().toLowerCase() === 'terrain'`);
    await sleep(300);
    const brushesVisible = await cdp.eval(`(() => {
      const names = ['Raise','Dig','Flatten','Smooth','Terrace','Pour','Drain','Paint'];
      return names.filter((nm) => Array.from(document.querySelectorAll('button')).some((b) => b.textContent.trim() === nm && b.getBoundingClientRect().width > 8));
    })()`);
    report.checks.terrainBrushesVisible = brushesVisible;
    if (brushesVisible.length < 8) report.errors.push(`Missing terrain brushes: ${brushesVisible.join(',')}`);
    await cdp.shot('mode_terrain.png');
    await cdp.clickBtn(`(b) => b.textContent.trim().toLowerCase() === 'objects'`);

    // 4. Camera popover — verify Camera Lenses > 0, Invert Mouse Y & popover visible unclipped!
    await cdp.clickBtn(`(b) => b.textContent.trim() === 'Camera'`);
    await sleep(300);
    const camInfo = await cdp.eval(`(() => {
      const sel = document.querySelector('select[aria-label="physicallybased.info Camera"]');
      const pop = sel ? sel.closest('div.absolute') : null;
      const r = pop ? pop.getBoundingClientRect() : null;
      return {
        lensCount: sel ? Math.max(0, sel.options.length - 1) : -1,
        hasInvertY: document.body.innerText.includes('Invert Mouse Y'),
        popoverHeight: r ? Math.round(r.height) : 0,
      };
    })()`);
    report.checks.cameraPopover = camInfo;
    if (camInfo.lensCount <= 0) report.errors.push(`Camera lenses empty: ${camInfo.lensCount}`);
    if (camInfo.popoverHeight < 80) report.errors.push(`Camera popover clipped/hidden: h=${camInfo.popoverHeight}`);
    await cdp.shot('pop_camera.png');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

    // 5. Sun popover — verify Time of Day + Climate buttons & unclipped height!
    await cdp.clickBtn(`(b) => b.textContent.includes('Day 1')`);
    await sleep(300);
    const sunInfo = await cdp.eval(`(() => {
      const hasTod = document.body.innerText.includes('Morning') && document.body.innerText.includes('Climate: Rain');
      const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Morning');
      const pop = btn ? btn.closest('div.absolute') : null;
      const r = pop ? pop.getBoundingClientRect() : null;
      return { hasTod, popoverHeight: r ? Math.round(r.height) : 0 };
    })()`);
    report.checks.sunPopover = sunInfo;
    if (!sunInfo.hasTod || sunInfo.popoverHeight < 80) report.errors.push(`Sun popover invalid/clipped: ${JSON.stringify(sunInfo)}`);
    await cdp.shot('pop_sun.png');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

    // 6. Check Bottom Dock Animation tab stays inside bottom dock!
    await cdp.clickBtn(`(b) => b.textContent.trim() === 'Animation' && b.getBoundingClientRect().top > 500`);
    await sleep(250);
    report.checks.bottomAnimStayedIn3D = await cdp.eval(`document.body.innerText.includes('Open Animate Lab')`);
    if (!report.checks.bottomAnimStayedIn3D) report.errors.push('Bottom Animation tab hijacked workspace');
    await cdp.shot('dock_bottom_animation.png');

    // 7. Visit ALL remaining 18 workspaces & run targeted checks
    const workspaces = [
      'shaders', 'animate', 'visualscripting', 'script', 'assets', 'debugger', 'settings',
      'physics', 'softtissue', 'particles', 'voxel', 'items', 'audio', 'medical', 'emotion', 'bodily', 'agent', 'plugins'
    ];
    for (const ws of workspaces) {
      cdp.curScope = `ws:${ws}`;
      await cdp.eval(`window.__niuOpenWorkspace && window.__niuOpenWorkspace(${JSON.stringify(ws)})`);
      await sleep(900);
      await cdp.shot(`ws_${ws}.png`);

      if (ws === 'debugger') {
        const txt = await cdp.eval(`document.body.innerText`);
        const m = txt.match(/Δm\s*([-\d.]+)\s*kg/);
        const val = m ? Number(m[1]) : null;
        report.checks.debuggerMassDeltaKg = val;
        if (val !== null && Math.abs(val) > 500) report.errors.push(`Huge mass drift in Debugger: ${val} kg`);
      }
      if (ws === 'physics') {
        const txt = await cdp.eval(`document.body.innerText`);
        report.checks.physicsHasLastStep = txt.includes('Last Step (ms)');
        const m = txt.match(/Mass Drift Δm\s*([-\d.]+)\s*kg/);
        report.checks.physicsMassDeltaKg = m ? Number(m[1]) : null;
      }
      if (ws === 'plugins') {
        const txt = await cdp.eval(`document.body.innerText`);
        const m = txt.match(/Active:\s*(\d+)\/(\d+)/);
        report.checks.pluginsCount = m ? Number(m[2]) : 0;
        if ((m ? Number(m[2]) : 0) < 1) report.errors.push('Plugins grid is still 0/0');
      }
      if (ws === 'animate') {
        report.checks.animateHasUalFilter = await cdp.eval(`Boolean(document.querySelector('select[aria-label="UAL clip category"]')) && document.body.innerText.includes('Preview Live')`);
      }
      if (ws === 'visualscripting') {
        const txt = await cdp.eval(`document.body.innerText`);
        report.checks.vsHasStarterNodes = !txt.includes('0 nodes · 0 edges');
      }
      if (ws === 'script') {
        const txt = await cdp.eval(`document.body.innerText`);
        report.checks.scriptHasStarter = !txt.includes('No file selected');
      }
      if (ws === 'medical') {
        report.checks.medicalHasAgentSelected = await cdp.eval(`(() => { const s = document.querySelector('select'); return s ? s.value !== '' : false; })()`);
      }
      if (ws === 'audio') {
        report.checks.audioNoDeadDuplicate = await cdp.eval(`document.querySelectorAll('button').length > 0 && !Array.from(document.querySelectorAll('button')).some((b) => b.textContent.trim() === 'Attach to Selected')`);
      }
    }

    report.errorsByScope = cdp.errorsByScope;
    const totalErrs = Object.values(cdp.errorsByScope).reduce((a, arr) => a + arr.length, 0);
    if (totalErrs > 0) report.errors.push(`Runtime console/page errors: ${totalErrs}`);
    report.ok = report.errors.length === 0;
  } catch (err) {
    report.errors.push(String(err && err.stack ? err.stack : err));
  } finally {
    if (cdp) cdp.close();
    try { proc.kill(); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'v32_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})();

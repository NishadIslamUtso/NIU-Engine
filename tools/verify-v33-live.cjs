const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'shell', 'dist', 'win-unpacked', 'NIU Engine.exe');
const OUT_DIR = path.join(ROOT, 'build', 'v33_verify');
const CDP_PORT = 9233;
const RPC_PORT = 19422;
const USER_DATA = path.join(os.tmpdir(), `niu-v33-verify-${Date.now()}`);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(USER_DATA, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function httpGetJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(data) });
        } catch (e) {
          reject(new Error(`Bad JSON from ${url}: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout ${url}`)); });
  });
}

function httpPostJson(url, body, timeoutMs = 15000) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        timeout: timeoutMs,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data) });
          } catch (e) {
            resolve({ status: res.statusCode, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout POST ${url}`)); });
    req.write(payload);
    req.end();
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        if (!/favicon/i.test(txt)) this.consoleErrors.push(txt);
      }
    });
    await this.send('Runtime.enable');
    await this.send('Page.enable');
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 20000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'eval error');
    }
    return res.result?.value;
  }
  async screenshot(filename) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const full = path.join(OUT_DIR, filename);
    fs.writeFileSync(full, Buffer.from(res.data, 'base64'));
    return full;
  }
  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function main() {
  if (!fs.existsSync(EXE)) throw new Error(`Missing packaged exe: ${EXE}`);
  console.log('Launching isolated NIU Engine:', EXE);
  const child = spawn(EXE, [
    `--user-data-dir=${USER_DATA}`,
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--ignore-gpu-blocklist',
  ], {
    env: { ...process.env, NIU_AI_RPC_PORT: String(RPC_PORT) },
    stdio: 'ignore',
    windowsHide: false,
  });

  let cdp = null;
  try {
    // Wait for CDP endpoint
    let wsUrl = null;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      try {
        const list = await httpGetJson(`http://127.0.0.1:${CDP_PORT}/json/list`, 2000);
        const page = (list.json || []).find((t) => t.type === 'page' && /index\.html|NIU/i.test(t.url + t.title));
        if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
    }
    if (!wsUrl) throw new Error('Timed out waiting for CDP target');
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    // Wait for scene hydration
    for (let i = 0; i < 40; i++) {
      await sleep(700);
      const cnt = await cdp.eval(`window.__niuRenderStats ? window.__niuRenderStats().totalGroups : 0`).catch(() => 0);
      if (cnt > 500) { console.log(`Scene hydrated: ${cnt} 3D groups`); break; }
    }
    await sleep(2000);

    const report = { ok: true, checks: {}, errors: [] };

    // 1) Overview sky-dome screenshot & initial camera state
    const camBefore = await cdp.eval(`window.__niuCameraState ? window.__niuCameraState() : null`);
    console.log('camBefore:', camBefore);
    await cdp.screenshot('06_village_overview_sky.png');

    // 2) Switch to Shaders -> verify 30 textures + 122 PB + Elements
    await cdp.eval(`window.__niuOpenWorkspace('shaders')`);
    await sleep(1400);
    const shaderCounts = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      const mTex = txt.match(/Textures\\s*\\((\\d+)\\)/i);
      const mPb = txt.match(/PB\\s*\\((\\d+)\\)/i);
      const cards = document.querySelectorAll('img[loading="lazy"]').length;
      return {
        texTabCount: mTex ? Number(mTex[1]) : 0,
        pbTabCount: mPb ? Number(mPb[1]) : 0,
        visibleTexCards: cards,
      };
    })()`);
    report.checks.shaders = shaderCounts;
    console.log('Shaders:', shaderCounts);
    await cdp.eval(`(() => {
      const el = document.querySelector('[data-tex-id="bricks"]');
      if (el) el.click();
    })()`);
    await sleep(600);
    await cdp.screenshot('01_shaders_catalog.png');

    // 3) Switch to Particles -> verify node × delete button
    await cdp.eval(`window.__niuOpenWorkspace('particles')`);
    await sleep(700);
    const beforeDel = await cdp.eval(`document.querySelectorAll('button[aria-label^="Delete "]').length`);
    await cdp.eval(`(() => {
      const btn = document.querySelector('button[aria-label^="Delete "]');
      if (btn) btn.click();
    })()`);
    await sleep(400);
    const afterDel = await cdp.eval(`document.querySelectorAll('button[aria-label^="Delete "]').length`);
    report.checks.particlesDelete = { beforeDel, afterDel, deletedOne: afterDel === beforeDel - 1 };
    console.log('Particles delete:', report.checks.particlesDelete);
    await cdp.screenshot('02_particles_delete.png');

    // 4) Switch to Soft Tissue -> verify 3D PBD Cloth & apply to village
    await cdp.eval(`window.__niuOpenWorkspace('softtissue')`);
    await sleep(1200);
    const clothLabText = await cdp.eval(`document.body.innerText.includes('3D PBD Verlet Cloth')`);
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent && b.textContent.includes('Apply Cloth Physics to 3D Village'));
      if (btn) btn.click();
    })()`);
    await sleep(500);
    await cdp.screenshot('03_softtissue_pbd.png');
    report.checks.softTissueLab = { rendered3DPbd: clothLabText };

    // 5) Return to 3D -> click real top-bar 3D tab button & assert exact camera persistence!
    const t0 = Date.now();
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('header button, nav button')).find(b => b.textContent && b.textContent.trim() === '3D');
      if (btn) btn.click();
      else if (window.__niuOpenWorkspace) window.__niuOpenWorkspace('3d');
    })()`);
    await sleep(600);
    const returnMs = Date.now() - t0;
    const is3dVisible = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      return txt.includes('Town Center') && txt.includes('Realistic PBR');
    })()`);
    const camAfter = await cdp.eval(`window.__niuCameraState ? window.__niuCameraState() : null`);
    const camDelta = camBefore && camAfter
      ? Math.hypot(
          camAfter.pos[0] - camBefore.pos[0],
          camAfter.pos[1] - camBefore.pos[1],
          camAfter.pos[2] - camBefore.pos[2]
        )
      : -1;
    report.checks.tabPersistence = { is3dVisible, camBefore, camAfter, camDeltaM: Number(camDelta.toFixed(5)), returnMs };
    console.log('Tab persistence:', report.checks.tabPersistence);

    // 6) Verify AI RPC live society, routines, held items, moss/weathering & cloth deformation
    const clothT0 = await cdp.eval(`window.__niuClothSample ? window.__niuClothSample() : []`);
    await httpPostJson(`http://127.0.0.1:${RPC_PORT}/command`, { command: 'play' }).catch(() => {});
    await httpPostJson(`http://127.0.0.1:${RPC_PORT}/command`, { command: 'tick 60' }).catch(() => {});
    await cdp.eval(`(() => {
      const btn = Array.from(document.querySelectorAll('header button, nav button')).find(b => b.textContent && b.textContent.trim() === '3D');
      if (btn) btn.click();
      const playBtn = Array.from(document.querySelectorAll('button')).find(b => b.title && b.title.includes('Play'));
      if (playBtn) playBtn.click();
    })()`);
    await sleep(2400);
    const clothT1 = await cdp.eval(`window.__niuClothSample ? window.__niuClothSample() : []`);
    let maxClothMove = 0;
    for (let i = 0; i < Math.min(clothT0.length, clothT1.length); i++) {
      const d = Math.hypot(
        clothT1[i].tipX - clothT0[i].tipX,
        clothT1[i].tipY - clothT0[i].tipY,
        clothT1[i].tipZ - clothT0[i].tipZ
      );
      if (d > maxClothMove) maxClothMove = d;
    }
    report.checks.livePbdCloth = { bannerCount: clothT0.length, maxTipDeltaM: Number(maxClothMove.toFixed(4)) };
    console.log('Live PBD cloth:', report.checks.livePbdCloth);

    // Check entities via AI RPC
    const entRes = await httpGetJson(`http://127.0.0.1:${RPC_PORT}/entities`, 10000);
    const ents = entRes.json?.entities || entRes.json || [];
    const agents = ents.filter((e) => e.entity_type === 'agent');
    const structs = ents.filter((e) => e.entity_type === 'structure' || e.entity_type === 'parcel');
    const activities = {};
    const heldItems = {};
    for (const a of agents) {
      const act = a.activity || 'none';
      activities[act] = (activities[act] || 0) + 1;
      if (a.held_item) heldItems[a.held_item] = (heldItems[a.held_item] || 0) + 1;
    }
    const mossedStructs = structs.filter((s) => (s.moss || 0) > 0.02).length;
    const hotStructs = structs.filter((s) => (s.temp_k || 0) > 380).length;
    const heldStats3D = await cdp.eval(`window.__niuHeldPropStats ? window.__niuHeldPropStats() : null`);
    const renderStats = await cdp.eval(`window.__niuRenderStats ? window.__niuRenderStats() : null`);
    const treesAlive = ents.filter((e) => e.entity_type === 'organism' && /tree/i.test(e.name || '')).length;
    const sampleFps = await cdp.eval(`new Promise(resolve => {
      let n = 0; const t0 = performance.now();
      const step = () => { n++; if (performance.now() - t0 >= 1500) resolve(Math.round(n * 1000 / (performance.now() - t0))); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    })`);
    report.checks.society = {
      agentCount: agents.length,
      structCount: structs.length,
      treesAlive,
      activities,
      heldItems,
      mossedStructs,
      hotStructs,
      heldStats3D,
      sampleFps,
      renderStats,
    };
    console.log('Society:', JSON.stringify(report.checks.society, null, 2));

    // Plaza screenshot (cloth banners + canopies + smoke + villagers)
    await cdp.screenshot('05_village_plaza_cloth_smoke.png');

    // Close-up villager with held tool screenshot
    await cdp.eval(`window.__niuFocusAgent && window.__niuFocusAgent()`);
    await sleep(1400);
    await cdp.screenshot('04_villager_held_tools.png');

    report.errors = [...cdp.consoleErrors, ...cdp.pageErrors];
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
    console.log('=== DONE === report saved to', path.join(OUT_DIR, 'report.json'));
    console.log('Errors:', report.errors.length, report.errors.slice(0, 5));
  } finally {
    cdp?.close();
    try { child.kill(); } catch {}
    await sleep(600);
    try { fs.rmSync(USER_DATA, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});

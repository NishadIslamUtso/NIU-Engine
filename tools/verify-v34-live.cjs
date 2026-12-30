const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'shell', 'dist', 'win-unpacked', 'NIU Engine.exe');
const OUT_DIR = path.join(ROOT, 'artifacts', 'v34-check');
const CDP_PORT = 9234;
const RPC_PORT = 19423;
const USER_DATA = path.join(os.tmpdir(), `niu-v34-verify-${Date.now()}`);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(USER_DATA, { recursive: true });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function httpGetJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(data) }); }
        catch (e) { reject(new Error(`Bad JSON from ${url}: ${data.slice(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout ${url}`)); });
  });
}

function httpPostJson(url, body, timeoutMs = 20000) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      {
        hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        timeout: timeoutMs,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try { resolve({ status: res.statusCode, json: JSON.parse(data) }); }
          catch (e) { resolve({ status: res.statusCode, raw: data }); }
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
    this.wsUrl = wsUrl; this.ws = null; this.seq = 1;
    this.pending = new Map(); this.consoleErrors = []; this.pageErrors = [];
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
    await this.send('Page.bringToFront').catch(() => {});
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 35000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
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
  close() { try { this.ws?.close(); } catch {} }
}

async function main() {
  if (!fs.existsSync(EXE)) throw new Error(`Missing packaged exe: ${EXE}`);
  const recipesJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'recipes.json'), 'utf8'));
  const recipeCount = Array.isArray(recipesJson.recipes) ? recipesJson.recipes.length : 0;

  console.log('Launching isolated NIU Engine v34:', EXE);
  const child = spawn(EXE, [
    `--user-data-dir=${USER_DATA}`,
    `--remote-debugging-port=${CDP_PORT}`,
    '--no-sandbox',
    '--ignore-gpu-blocklist',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-features=CalculateNativeWinOcclusion',
  ], {
    env: { ...process.env, NIU_AI_RPC_PORT: String(RPC_PORT) },
    stdio: 'ignore',
    windowsHide: false,
  });

  let cdp = null;
  try {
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

    // Wait for scene hydration + GLB LOD extraction
    let initialGroups = 0;
    for (let i = 0; i < 45; i++) {
      await sleep(700);
      initialGroups = await cdp.eval(`window.__niuRenderStats ? window.__niuRenderStats().totalGroups : 0`).catch(() => 0);
      if (initialGroups > 500) { console.log(`Scene hydrated: ${initialGroups} groups`); break; }
    }
    await sleep(2200);

    const report = { ok: true, checks: { recipeCount }, errors: [] };

    // Screenshot 3: Elevated village panorama showing GLB-extracted distant building LODs
    await sleep(1200);
    await cdp.eval(`window.__niuMoveCamera && window.__niuMoveCamera(620, 78, 725, 520, 6, 595)`);
    await sleep(1200);
    await cdp.screenshot('03_distant_glb_lods.png');

    // Return to Town Center and start live simulation playback
    await cdp.eval(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent && x.textContent.trim() === 'Town Center');
      if (b) b.click();
      const playBtn = Array.from(document.querySelectorAll('button')).find(x => x.title && x.title.includes('Play'));
      if (playBtn) playBtn.click();
    })()`);
    await httpPostJson(`http://127.0.0.1:${RPC_PORT}/command`, { command: 'play' }).catch(() => {});

    // Measure live running Plaza FPS over 3 seconds
    const sampleFps = await cdp.eval(`new Promise(resolve => {
      let n = 0; const t0 = performance.now();
      const step = () => { n++; if (performance.now() - t0 >= 3000) resolve(Math.round(n * 1000 / (performance.now() - t0))); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    })`);
    const statsBefore = await cdp.eval(`window.__niuRenderStats ? window.__niuRenderStats() : null`);
    await cdp.screenshot('01_plaza_running_v34.png');

    // Advance 120 live simulation ticks and check entity stability (zero fruit/fungi explosion!)
    await httpPostJson(`http://127.0.0.1:${RPC_PORT}/command`, { command: 'tick 120' }).catch(() => {});
    await sleep(2400);
    const statsAfter = await cdp.eval(`window.__niuRenderStats ? window.__niuRenderStats() : null`);
    let entRes;
    try {
      entRes = await httpGetJson(`http://127.0.0.1:${RPC_PORT}/entities`, 25000);
    } catch {
      await sleep(1500);
      entRes = await httpGetJson(`http://127.0.0.1:${RPC_PORT}/entities`, 25000);
    }
    const ents = entRes.json?.entities || entRes.json || [];
    const agents = ents.filter((e) => e.entity_type === 'agent');
    const orgs = ents.filter((e) => e.entity_type === 'organism');
    const parcels = ents.filter((e) => e.entity_type === 'parcel' || e.entity_type === 'structure');
    const fruits = parcels.filter((e) => String(e.name || '').startsWith('Fruit:'));
    const thoughtsCount = agents.filter((a) => (a.thought || '').trim().length > 4).length;

    report.checks.performance = {
      runningPlazaFps: sampleFps,
      initialGroups,
      groupsAfter120Ticks: statsAfter?.totalGroups ?? 0,
      orgCount: orgs.length,
      fruitCount: fruits.length,
      agentCount: agents.length,
      thoughtsCount,
      glbBuildingLodActive: Boolean(statsAfter?.glbBuildingLodActive),
      waterDepthTexActive: Boolean(statsAfter?.waterDepthTexActive),
      statsBefore,
      statsAfter,
    };
    console.log('Performance & Stability:', JSON.stringify(report.checks.performance, null, 2));

    // Screenshot 2: Exact harbor/river shoreline view (gx=56..60, x=678..726, z=630..654)
    await cdp.eval(`window.__niuMoveCamera && window.__niuMoveCamera(646, 15, 608, 694, -0.35, 650)`);
    console.log('River view: Harbor river channel (646,15,608 -> 694,-0.35,650)');
    await sleep(1000);
    await cdp.screenshot('02_river_caustics_foam.png');

    // Screenshot 4: Close-up villager with a real held tool (hammer/axe/spear/hoe/book/lantern)
    const focusInfo = await cdp.eval(`window.__niuFocusAgent ? window.__niuFocusAgent(true) : null`);
    await sleep(1200);
    await cdp.screenshot('04_villager_held_tool_closeup.png');
    report.checks.heldProps = await cdp.eval(`window.__niuHeldPropStats ? window.__niuHeldPropStats() : null`);
    report.checks.focusedAgent = focusInfo;
    console.log('Focus agent:', focusInfo, 'Held props:', report.checks.heldProps);

    // Screenshot 5: Collapse Structures, expand Villagers in LeftDock, click first villager row & test inline Mind & Talk
    await cdp.eval(`(() => {
      const sRow = Array.from(document.querySelectorAll('button')).find(el => {
        const t = (el.textContent || '').trim();
        return t.includes('Structures') && /\\d{3}/.test(t);
      });
      if (sRow) sRow.click();
    })()`);
    await sleep(350);
    const expandedV = await cdp.eval(`(() => {
      const vRow = Array.from(document.querySelectorAll('button')).find(el => (el.textContent || '').includes('Villagers'));
      if (vRow) { vRow.click(); return vRow.textContent.trim(); }
      return null;
    })()`);
    console.log('Expanded Villagers group:', expandedV);
    await sleep(500);
    const agentTreeClicked = await cdp.eval(`(() => {
      const targetNames = ['Amina Rahman', 'Tariq Sato', 'Lina Haddad', 'Rafi Hossain'];
      const leafBtns = Array.from(document.querySelectorAll('button')).filter(x => (x.textContent || '').trim().length < 45);
      for (const nm of targetNames) {
        const el = leafBtns.find(x => (x.textContent || '').includes(nm));
        if (el) { el.click(); return el.textContent.trim(); }
      }
      const span = Array.from(document.querySelectorAll('span')).find(s => targetNames.includes((s.textContent || '').trim()));
      if (span) { (span.closest('button') || span.parentElement || span).click(); return span.textContent.trim(); }
      return null;
    })()`);
    await sleep(900);
    const chipClicked = await cdp.eval(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('What are you doing'));
      if (b) { b.click(); return true; }
      return false;
    })()`);
    await sleep(3600);
    const mindTalkCheck = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      return {
        hasMindTalkCard: txt.includes('Mind & Talk'),
        hasOfflineOrLlmBadge: /OFFLINE COGNITIVE|LOCAL LLM/i.test(txt),
        hasThoughtQuotes: txt.includes('“') && txt.includes('”'),
        sampleSnippet: txt.includes('Mind & Talk') ? txt.slice(txt.indexOf('Mind & Talk'), txt.indexOf('Mind & Talk') + 380) : '',
      };
    })()`);
    report.checks.mindTalk = { agentTreeClicked, chipClicked, ...mindTalkCheck };
    console.log('Mind & Talk:', JSON.stringify(report.checks.mindTalk, null, 2));
    await cdp.screenshot('05_inspector_mind_talk.png');

    report.errors = [...cdp.consoleErrors, ...cdp.pageErrors];
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
    console.log('=== V34 VERIFY DONE === report:', path.join(OUT_DIR, 'report.json'));
    console.log('Errors:', report.errors.length, report.errors.slice(0, 6));
    if (report.errors.length > 0) process.exitCode = 1;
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

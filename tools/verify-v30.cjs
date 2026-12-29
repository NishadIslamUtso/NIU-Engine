// Zero-dependency Electron CDP verifier for NIU Engine v30 (uses Node 24 native WebSocket + fetch).
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const exePath = path.join(repoRoot, 'shell', 'dist', 'win-unpacked', 'NIU Engine.exe');
const outDir = path.join(repoRoot, 'build', 'v30_verify');
fs.mkdirSync(outDir, { recursive: true });

const PORT = 9229;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPageTarget(timeoutMs = 30000) {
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
  throw new Error('Timed out waiting for Electron CDP target');
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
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
        this.pageErrors.push(txt);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(txt);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }
  async shot(filename) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(outDir, filename);
    fs.writeFileSync(p, Buffer.from(data, 'base64'));
    return p;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

(async () => {
  const report = { ok: false, checks: {}, errors: [] };
  const proc = spawn(exePath, [`--remote-debugging-port=${PORT}`], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  let cdp = null;
  try {
    const page = await waitForPageTarget(30000);
    cdp = new CdpClient(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // Wait for Grand Village to finish booting & UAL GLB to load
    await cdp.eval(`new Promise((res) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const info = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
        if ((info && info.ualClipsCount >= 40 && Object.keys(info.sampleHeights || {}).length >= 3) || Date.now() - t0 > 22000) {
          clearInterval(iv);
          res(true);
        }
      }, 400);
    })`);
    await sleep(3200);

    // Measure warm overview FPS over 1.2s
    report.checks.overviewFps = await cdp.eval(`new Promise((res) => {
      let n = 0; const t0 = performance.now();
      const f = () => { n++; if (performance.now() - t0 >= 1200) res(Math.round(n * 1000 / (performance.now() - t0))); else requestAnimationFrame(f); };
      requestAnimationFrame(f);
    })`);
    await cdp.shot('v30_overview.png');

    // Test all native C++/CUDA solvers live through Electron IPC bridge!
    const runCmd = (cmd) => cdp.eval(`window.niu.call({ type: 'command', command: ${JSON.stringify(cmd)}, params: {} })`);
    report.checks.chemProbe = await runCmd('chem_probe');
    report.checks.demProbe = await runCmd('dem_probe');
    report.checks.demOn = await runCmd('dem_on');
    report.checks.demStep = await cdp.eval(`window.niu.call({ type: 'step' })`);
    report.checks.demOff = await runCmd('dem_off');
    report.checks.sphOn = await runCmd('sph_on');
    report.checks.sphStep = await cdp.eval(`window.niu.call({ type: 'step' })`);
    report.checks.sphOff = await runCmd('sph_off');
    report.checks.chronoOn = await runCmd('chrono_on');
    report.checks.chronoStep = await cdp.eval(`window.niu.call({ type: 'step' })`);
    report.checks.chronoOff = await runCmd('chrono_off');

    for (const [k, v] of Object.entries(report.checks)) {
      if (typeof v === 'object' && v && 'success' in v && !v.success) {
        report.errors.push(`${k} failed: ${JSON.stringify(v)}`);
      }
    }

    // Move camera into the Central Market Plaza (within 42 m of villagers!) so UAL mixers bind & play!
    await cdp.eval(`window.__niuMoveCamera && window.__niuMoveCamera(534, 9.5, 622, 534, 5.2, 606)`);
    await sleep(600);
    const agInfo = await cdp.eval(`window.__niuFocusAgent && window.__niuFocusAgent()`);
    report.checks.focusedAgentBefore = agInfo;

    // Verify Play mode + live UAL animations + thriving animals + running FPS
    const playBtnClicked = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const b = btns.find((x) => x.textContent.trim() === 'Play' || x.title?.toLowerCase().includes('play'));
      if (b) { b.click(); return true; }
      return false;
    })()`);
    report.checks.playBtnClicked = playBtnClicked;
    await sleep(3800);

    // Zoom close to an unobstructed visible villager in the open central plaza!
    await cdp.eval(`(() => {
      const info = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
      const all = info?.agents || [];
      const inPlaza = all.filter((a) => a.hipsWorld[0] >= 505 && a.hipsWorld[0] <= 565 && a.hipsWorld[2] >= 585 && a.hipsWorld[2] <= 630);
      const movers = inPlaza.filter((a) => /Walk|Jog_Fwd|Sprint/.test(a.activeClip) && a.speedMps > 0.35);
      const ag = movers[0] || inPlaza[0] || all.find((a) => a.speedMps > 0.35) || all[0];
      if (ag && window.__niuMoveCamera) {
        const [x, y, z] = ag.hipsWorld;
        // Aim camera from the open plaza center toward the villager so it's never inside a wall
        const dx = 534 - x, dz = 606 - z;
        const len = Math.hypot(dx, dz);
        const ux = len > 0.5 ? dx / len : 0.72;
        const uz = len > 0.5 ? dz / len : 0.69;
        window.__niuMoveCamera(x + ux * 3.2, y + 0.55, z + uz * 3.2, x, y + 0.1, z);
      }
    })()`);
    await sleep(900);

    // Sample live hand/foot swing arcs over 1.4s while measuring running FPS
    const animAndFps = await cdp.eval(`new Promise((res) => {
      const start = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
      let n = 0; const t0 = performance.now();
      const tracks = new Map();
      const f = () => {
        n++;
        const cur = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
        if (cur && cur.agents) {
          for (const a of cur.agents) {
            if (!tracks.has(a.id)) tracks.set(a.id, { hand: [], foot: [], clip: a.activeClip });
            const tr = tracks.get(a.id);
            tr.clip = a.activeClip;
            if (a.handRRel) tr.hand.push(a.handRRel);
            if (a.footRRel) tr.foot.push(a.footRRel);
          }
        }
        if (performance.now() - t0 >= 1400) {
          const fps = Math.round(n * 1000 / (performance.now() - t0));
          const arc = (pts) => {
            let best = 0;
            for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
              const d = Math.hypot(pts[i][0]-pts[j][0], pts[i][1]-pts[j][1], pts[i][2]-pts[j][2]);
              if (d > best) best = d;
            }
            return best;
          };
          let maxHand = 0, maxFoot = 0;
          const activeClips = {};
          for (const [, tr] of tracks) {
            maxHand = Math.max(maxHand, arc(tr.hand));
            maxFoot = Math.max(maxFoot, arc(tr.foot));
            activeClips[tr.clip] = (activeClips[tr.clip] || 0) + 1;
          }
          res({
            fps,
            ualClipsCount: start?.ualClipsCount ?? 0,
            humanMixersCount: cur?.humanMixersCount ?? 0,
            animalMixersCount: cur?.animalMixersCount ?? 0,
            animalCount: cur?.animalCount ?? 0,
            maxHandSwingArcM: Number(maxHand.toFixed(3)),
            maxFootSwingArcM: Number(maxFoot.toFixed(3)),
            activeClips,
            sampleHeights: cur?.sampleHeights ?? {},
          });
        } else requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    })`);
    report.checks.liveAnim = animAndFps;
    await cdp.shot('v30_plaza_stride.png');

    // Pause and open Physics workspace via __niuOpenWorkspace
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const b = btns.find((x) => x.title?.toLowerCase().includes('pause') || x.textContent.trim() === 'pause');
      if (b) b.click();
    })()`);
    await sleep(300);
    await cdp.eval(`window.__niuOpenWorkspace && window.__niuOpenWorkspace('physics')`);
    await sleep(900);
    await cdp.shot('v30_physics_solvers.png');

    // Open Animate workspace with UAL 45-clip library selector
    await cdp.eval(`window.__niuOpenWorkspace && window.__niuOpenWorkspace('animate')`);
    await sleep(900);
    report.checks.hasUalDropdown = await cdp.eval(`Boolean(document.querySelector('select[aria-label="UAL animation clip library"]'))`);
    await cdp.shot('v30_animate_ual.png');

    report.checks.consoleErrors = cdp.consoleErrors;
    report.checks.pageErrors = cdp.pageErrors;
    if (cdp.pageErrors.length > 0) report.errors.push(`pageErrors: ${cdp.pageErrors.length}`);
    if ((animAndFps.ualClipsCount || 0) < 40) report.errors.push(`ualClipsCount too low: ${animAndFps.ualClipsCount}`);
    if ((animAndFps.humanMixersCount || 0) < 1) report.errors.push(`humanMixersCount is 0`);
    if ((animAndFps.animalCount || 0) < 120) report.errors.push(`animalCount too low: ${animAndFps.animalCount}`);
    if ((animAndFps.maxHandSwingArcM || 0) < 0.30) report.errors.push(`maxHandSwingArcM too low: ${animAndFps.maxHandSwingArcM}`);
    if (Object.keys(animAndFps.activeClips || {}).some((c) => /Walk|Jog_Fwd|Sprint/.test(c)) && (animAndFps.maxFootSwingArcM || 0) < 0.45) {
      report.errors.push(`maxFootSwingArcM too low for striding clip: ${animAndFps.maxFootSwingArcM}`);
    }
    if (!Object.keys(animAndFps.activeClips || {}).some((c) => /Walk|Jog_Fwd|Sprint|Idle_Talking|Interact|PickUp_Table|Fixing_Kneeling|Sword_Attack/.test(c))) {
      report.errors.push(`No expected UAL clip active: ${JSON.stringify(animAndFps.activeClips)}`);
    }

    report.ok = report.errors.length === 0;
  } catch (err) {
    report.errors.push(String(err?.stack || err));
  } finally {
    if (cdp) cdp.close();
    try { proc.kill(); } catch {}
    fs.writeFileSync(path.join(outDir, 'v30_report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }
})();

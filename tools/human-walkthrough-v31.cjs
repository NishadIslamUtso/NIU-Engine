// Human-style interactive desktop walkthrough for NIU Engine v31 using real CDP mouse/keyboard/wheel input.
// (cua-driver.exe is not installed on this host; Node 24 native WebSocket drives Electron directly.)
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const exePath = path.join(repoRoot, 'shell', 'dist', 'win-unpacked', 'NIU Engine.exe');
const outDir = path.join(repoRoot, 'build', 'v31_verify');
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
  async mouseClick(x, y, button = 'left') {
    const btns = button === 'right' ? 2 : 1;
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await sleep(40);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: btns, clickCount: 1 });
    await sleep(60);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
    await sleep(120);
  }
  async mouseDrag(x1, y1, x2, y2, button = 'left', steps = 12) {
    const btns = button === 'right' ? 2 : 1;
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', buttons: 0 });
    await sleep(40);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button, buttons: btns, clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const mx = x1 + ((x2 - x1) * i) / steps;
      const my = y1 + ((y2 - y1) * i) / steps;
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my, button, buttons: btns });
      await sleep(22);
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button, buttons: 0, clickCount: 1 });
    await sleep(120);
  }
  async wheel(x, y, deltaY) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
    await sleep(150);
  }
  async pressKey(key, code = key, keyCode = 27) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
    await sleep(30);
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    await sleep(80);
  }
  async clickButtonByText(matcherExpr) {
    const rect = await this.eval(`(() => {
      const fn = ${matcherExpr};
      const btns = Array.from(document.querySelectorAll('button'));
      const b = btns.find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && !el.disabled && fn(el);
      });
      if (!b) return null;
      b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: (b.innerText || b.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60) };
    })()`);
    if (!rect) return null;
    await this.mouseClick(rect.x, rect.y, 'left');
    return rect;
  }
  async measureFps(durationMs = 1500) {
    return this.eval(`new Promise((res) => {
      let n = 0; const t0 = performance.now();
      const f = () => {
        n++;
        const el = performance.now() - t0;
        if (el >= ${durationMs}) res(Math.round(n * 1000 / el));
        else requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    })`);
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
  const report = { ok: false, inputMode: 'Electron CDP real mouse/keyboard/wheel', checks: {}, errors: [] };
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

    // 1. Wait for Grand Village to load & UAL GLB ready
    await cdp.eval(`new Promise((res) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const info = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
        if ((info && info.ualClipsCount >= 40 && Object.keys(info.sampleHeights || {}).length >= 3) || Date.now() - t0 > 26000) {
          clearInterval(iv);
          res(true);
        }
      }, 400);
    })`);
    await sleep(2500);
    report.checks.overviewFps = await cdp.measureFps(1400);

    // 2. Real right-mouse-drag orbit + wheel zoom on 3D canvas
    const canvasRect = await cdp.eval(`(() => {
      const c = document.querySelector('canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
    })()`);
    report.checks.canvasRect = canvasRect;
    if (!canvasRect) throw new Error('3D canvas not found');

    await cdp.mouseDrag(canvasRect.x, canvasRect.y, canvasRect.x + 120, canvasRect.y - 45, 'right', 12);
    await cdp.wheel(canvasRect.x, canvasRect.y, -240);
    await cdp.wheel(canvasRect.x, canvasRect.y, 120);
    report.checks.orbitAndZoomDone = true;

    // 3. Real click Play and verify sim ticks advance
    const tickBefore = await cdp.eval(`(() => {
      const m = document.body.innerText.match(/Tick\\s*[:#]?\\s*(\\d+)/i) || document.body.innerText.match(/\\b(\\d+)\\s*ticks?\\b/i);
      return m ? Number(m[1]) : null;
    })()`);
    const playClick = await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'Play' || (b.title || '').toLowerCase().includes('play')`);
    report.checks.playClick = playClick;
    await sleep(2600);
    const tickAfter = await cdp.eval(`(() => {
      const m = document.body.innerText.match(/Tick\\s*[:#]?\\s*(\\d+)/i) || document.body.innerText.match(/\\b(\\d+)\\s*ticks?\\b/i);
      return m ? Number(m[1]) : null;
    })()`);
    report.checks.ticks = { before: tickBefore, after: tickAfter };

    // Check where animals live vs camera & test Skeletons popover both in plaza AND near animals
    await cdp.eval(`window.__niuMoveCamera && window.__niuMoveCamera(534, 14, 628, 534, 5.2, 604)`);
    await sleep(1600);

    // 4. Real click Skeletons ▾ popover, capture screenshot, compare All Off / Humans Only / All On FPS!
    const skelBtn = await cdp.clickButtonByText(`(b) => b.textContent.includes('Skeletons')`);
    if (!skelBtn) report.errors.push('Skeletons ▾ button not found');
    report.checks.skeletonsBtn = skelBtn;
    await sleep(700);
    const skelStateAllOn = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
    report.checks.skelPlazaInitial = {
      activeHumanSkels: skelStateAllOn?.activeHumanSkels ?? -1,
      activeAnimalSkels: skelStateAllOn?.activeAnimalSkels ?? -1,
      humanMixersCount: skelStateAllOn?.humanMixersCount ?? -1,
      animalMixersCount: skelStateAllOn?.animalMixersCount ?? -1,
    };
    await cdp.shot('v31_skeleton_popover.png');

    // Click All Off (Max FPS)
    const allOffBtn = await cdp.clickButtonByText(`(b) => b.textContent.includes('All Off')`);
    await sleep(700);
    const offInfo = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
    const offFps = await cdp.measureFps(1500);
    report.checks.skelAllOff = {
      btn: allOffBtn?.text ?? null,
      activeHumanSkels: offInfo?.activeHumanSkels ?? -1,
      activeAnimalSkels: offInfo?.activeAnimalSkels ?? -1,
      fps: offFps,
    };
    if ((offInfo?.activeHumanSkels ?? -1) !== 0 || (offInfo?.activeAnimalSkels ?? -1) !== 0) {
      report.errors.push(`All Off left active skeletons: H=${offInfo?.activeHumanSkels}, A=${offInfo?.activeAnimalSkels}`);
    }

    // Click Humans Only
    const humansOnlyBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'Humans Only'`);
    await sleep(700);
    const hoInfo = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
    const hoFps = await cdp.measureFps(1500);
    report.checks.skelHumansOnly = {
      btn: humansOnlyBtn?.text ?? null,
      activeHumanSkels: hoInfo?.activeHumanSkels ?? -1,
      activeAnimalSkels: hoInfo?.activeAnimalSkels ?? -1,
      fps: hoFps,
    };
    if ((hoInfo?.activeHumanSkels ?? 0) < 1 || (hoInfo?.activeAnimalSkels ?? -1) !== 0) {
      report.errors.push(`Humans Only wrong counts: H=${hoInfo?.activeHumanSkels}, A=${hoInfo?.activeAnimalSkels}`);
    }

    // Click All On
    const allOnBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'All On'`);
    await sleep(700);
    const onInfo = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
    const onFps = await cdp.measureFps(1500);
    report.checks.skelAllOn = {
      btn: allOnBtn?.text ?? null,
      activeHumanSkels: onInfo?.activeHumanSkels ?? -1,
      activeAnimalSkels: onInfo?.activeAnimalSkels ?? -1,
      fps: onFps,
    };
    if ((onInfo?.activeHumanSkels ?? 0) < 1) {
      report.errors.push(`All On had 0 active humans`);
    }

    // Close popover with Escape key
    await cdp.pressKey('Escape', 'Escape', 27);
    await sleep(250);

    // 5. Real click terrain -> Raise -> real LMB drag on canvas
    const terrainBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim().toLowerCase() === 'terrain'`);
    await sleep(300);
    const raiseBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim().toLowerCase() === 'raise'`);
    await sleep(250);
    report.checks.terrainRaise = { terrainBtn: terrainBtn?.text ?? null, raiseBtn: raiseBtn?.text ?? null };
    if (!terrainBtn || !raiseBtn) report.errors.push('Terrain/Raise button not clicked');
    await cdp.mouseDrag(canvasRect.x - 20, canvasRect.y + 40, canvasRect.x + 55, canvasRect.y + 20, 'left', 10);
    // Switch back to objects/Select mode
    await cdp.clickButtonByText(`(b) => b.textContent.trim().toLowerCase() === 'objects'`);
    await cdp.clickButtonByText(`(b) => b.textContent.trim().toLowerCase() === 'select'`);
    await sleep(200);

    // 6. Real-select a villager using the left Scene "Filter nodes..." search box + real click on the entity row!
    const focusAgent = await cdp.eval(`(() => {
      const info = window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale();
      return info?.agents?.[0] || null;
    })()`);
    let selectedLabel = null;
    const setFilter = async (val) => {
      await cdp.eval(`(() => {
        const inp = document.querySelector('input[placeholder*="Filter nodes"]');
        if (!inp) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(val)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(450);
    };
    const clickTreeRow = async (predicateExpr) => {
      const rowRect = await cdp.eval(`(() => {
        const pred = ${predicateExpr};
        const els = Array.from(document.querySelectorAll('span.truncate')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left < 280 && r.top > 90 && r.top < 430 && r.width > 12 && r.height > 8 && pred((el.textContent || '').trim());
        });
        const el = els[0];
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + Math.min(40, r.width / 2)), y: Math.round(r.top + r.height / 2), text: (el.textContent || '').trim().slice(0, 50) };
      })()`);
      if (!rowRect) return null;
      await cdp.mouseClick(rowRect.x, rowRect.y, 'left');
      return rowRect;
    };
    if (focusAgent) {
      await setFilter(focusAgent.name);
      const row = await clickTreeRow(`(t) => t === ${JSON.stringify(focusAgent.name)} || t.includes(${JSON.stringify(focusAgent.name)})`);
      if (row) selectedLabel = row.text;
    }
    if (!selectedLabel) {
      // Fallback: expand Villagers bucket & click first visible villager row inside Scene panel
      await setFilter('');
      await cdp.clickButtonByText(`(b) => (b.textContent || '').includes('Villagers') && b.getBoundingClientRect().left < 280`);
      await sleep(300);
      const row = await clickTreeRow(`(t) => /(villager|farmer|trader|builder|lumberjack|herbalist|fisher|cook|guard|teacher|priest|baker)/i.test(t)`);
      if (row) selectedLabel = row.text;
    }
    await sleep(600);
    const hasLiveSkelRow = await cdp.eval(`document.body.innerText.includes('Live Skeleton')`);
    let forceOffBtn = null;
    let forceOnBtn = null;
    let countBeforeOverride = null;
    let countAfterForceOff = null;
    let countAfterForceOn = null;
    if (hasLiveSkelRow) {
      countBeforeOverride = (await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`))?.activeHumanSkels ?? null;
      forceOffBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'Force OFF'`);
      await sleep(600);
      countAfterForceOff = (await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`))?.activeHumanSkels ?? null;
      forceOnBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'Force ON'`);
      await sleep(600);
      countAfterForceOn = (await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`))?.activeHumanSkels ?? null;
    } else {
      report.errors.push('Inspector Live Skeleton row not visible after selecting villager');
    }
    report.checks.inspectorSkeleton = {
      selectedLabel,
      hasLiveSkelRow,
      forceOffClicked: Boolean(forceOffBtn),
      forceOnClicked: Boolean(forceOnBtn),
      countBeforeOverride,
      countAfterForceOff,
      countAfterForceOn,
    };
    await cdp.shot('v31_inspector_skeleton.png');

    // Clear Scene filter and check a real animal pasture (Cow) for activeAnimalSkels verification!
    await setFilter('Cow');
    const cowRow = await clickTreeRow(`(t) => /cow/i.test(t)`);
    if (cowRow) {
      await sleep(300);
      // Click Focus button in Inspector (title="Focus" or title="Focus (F)")
      await cdp.clickButtonByText(`(b) => (b.title || '').toLowerCase().includes('focus')`);
      await sleep(1100);
      const cowAllOn = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
      const cowAllOnFps = await cdp.measureFps(1400);
      await cdp.clickButtonByText(`(b) => b.textContent.includes('Skeletons')`);
      await sleep(300);
      await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'Humans Only'`);
      await sleep(600);
      const cowHumansOnly = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
      const cowHoFps = await cdp.measureFps(1400);
      await cdp.clickButtonByText(`(b) => b.textContent.includes('All Off')`);
      await sleep(600);
      const cowAllOff = await cdp.eval(`window.__niuInspectAnimAndScale && window.__niuInspectAnimAndScale()`);
      const cowOffFps = await cdp.measureFps(1400);
      await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'All On'`);
      await sleep(400);
      await cdp.pressKey('Escape', 'Escape', 27);
      report.checks.animalSkeletonGate = {
        cowSelected: cowRow.text,
        allOn: { animals: cowAllOn?.activeAnimalSkels ?? -1, humans: cowAllOn?.activeHumanSkels ?? -1, fps: cowAllOnFps },
        humansOnly: { animals: cowHumansOnly?.activeAnimalSkels ?? -1, humans: cowHumansOnly?.activeHumanSkels ?? -1, fps: cowHoFps },
        allOff: { animals: cowAllOff?.activeAnimalSkels ?? -1, humans: cowAllOff?.activeHumanSkels ?? -1, fps: cowOffFps },
      };
    }
    await setFilter('');

    // 7. Pause & open Physics tab via real click, click real solver buttons!
    await cdp.clickButtonByText(`(b) => (b.title || '').toLowerCase().includes('pause') || b.textContent.trim() === 'Pause'`);
    await sleep(300);
    const physTab = await cdp.clickButtonByText(`(b) => (b.textContent || '').trim().endsWith('Physics') || (b.innerText || '').trim() === 'Physics'`);
    if (!physTab) await cdp.eval(`window.__niuOpenWorkspace && window.__niuOpenWorkspace('physics')`);
    await sleep(900);

    const chemProbeBtn = await cdp.clickButtonByText(`(b) => b.textContent.includes('Cantera')`);
    await sleep(700);
    const demProbeBtn = await cdp.clickButtonByText(`(b) => b.textContent.trim() === 'Probe'`);
    await sleep(600);
    const demToggleBtn = await cdp.clickButtonByText(`(b) => b.textContent.includes('CUDA sm_86 DEM')`);
    await sleep(600);
    const sphToggleBtn = await cdp.clickButtonByText(`(b) => b.textContent.includes('FSI-SPH')`);
    await sleep(700);
    const physFullText = await cdp.eval(`document.body.innerText`);
    report.checks.physics = {
      physTab: physTab?.text ?? 'fallback',
      chemProbeBtn: chemProbeBtn?.text ?? null,
      demProbeBtn: demProbeBtn?.text ?? null,
      demToggleBtn: demToggleBtn?.text ?? null,
      sphToggleBtn: sphToggleBtn?.text ?? null,
      demActiveInText: /CUDA sm_86 DEM:\s*ON/i.test(physFullText),
      sphActiveInText: /FSI-SPH.*ON/i.test(physFullText),
      chemOkInText: /Cantera|Reaktoro/i.test(physFullText),
    };
    await cdp.shot('v31_physics_clicked.png');
    // Toggle DEM & SPH back OFF cleanly so GPU stays free
    if (demToggleBtn) await cdp.clickButtonByText(`(b) => b.textContent.includes('CUDA sm_86 DEM')`);
    if (sphToggleBtn) await cdp.clickButtonByText(`(b) => b.textContent.includes('FSI-SPH')`);
    await sleep(300);

    // 8. Real click Animate, Shaders, Assets, Settings tabs
    const visitedTabs = {};
    for (const tabName of ['Animate', 'Shaders', 'Assets', 'Settings']) {
      const btn = await cdp.clickButtonByText(`(b) => (b.innerText || b.textContent || '').trim().endsWith(${JSON.stringify(tabName)})`);
      if (!btn) await cdp.eval(`window.__niuOpenWorkspace && window.__niuOpenWorkspace(${JSON.stringify(tabName.toLowerCase())})`);
      await sleep(750);
      visitedTabs[tabName] = {
        clicked: btn?.text ?? 'fallback',
        len: await cdp.eval(`document.body.innerText.length`),
        hasUal: tabName === 'Animate' ? await cdp.eval(`Boolean(document.querySelector('select[aria-label="UAL animation clip library"]'))`) : undefined,
      };
      if (tabName === 'Animate') await cdp.shot('v31_workspaces_walkthrough.png');
    }
    report.checks.visitedTabs = visitedTabs;

    report.checks.consoleErrors = cdp.consoleErrors;
    report.checks.pageErrors = cdp.pageErrors;
    if (cdp.pageErrors.length > 0) report.errors.push(`pageErrors: ${cdp.pageErrors.length}`);
    report.ok = report.errors.length === 0;
  } catch (err) {
    report.errors.push(String(err && err.stack ? err.stack : err));
  } finally {
    if (cdp) cdp.close();
    try { proc.kill(); } catch {}
  }
  fs.writeFileSync(path.join(outDir, 'v31_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})();

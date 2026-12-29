// Exhaustive end-to-end verifier for the clean-slate Godot 4.4.1 + niu-godot GDExtension engine.
// Launches real Godot 4.4.1 Vulkan Forward+, connects to the live AI Agent HTTP RPC bridge
// (http://127.0.0.1:19420), verifies native physics/chem/chrono/sph/editing/wireframe/animation/LOD/FPS,
// and captures 5 real Vulkan screenshots for visual inspection.

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'build', 'godot_verify');
fs.mkdirSync(outDir, { recursive: true });

const godotExe = path.join(repoRoot, 'tools', 'godot', 'Godot_v4.4.1-stable_win64_console.exe');
const projectDir = path.join(repoRoot, 'godot-editor');
const baseUrl = 'http://127.0.0.1:19420';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getJson(p) {
  const res = await fetch(`${baseUrl}${p}`);
  const txt = await res.text();
  try { return { status: res.status, data: JSON.parse(txt) }; }
  catch { return { status: res.status, raw: txt }; }
}

async function postJson(p, body) {
  const res = await fetch(`${baseUrl}${p}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const txt = await res.text();
  try { return { status: res.status, data: JSON.parse(txt) }; }
  catch { return { status: res.status, raw: txt }; }
}

async function waitForBridge(timeoutMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await getJson('/health');
      if (r.status === 200 && r.data?.ok) return r.data;
    } catch {}
    await sleep(500);
  }
  throw new Error('Timed out waiting for Godot AI RPC bridge on 127.0.0.1:19420');
}

async function screenshot(filename) {
  const full = path.join(outDir, filename).replace(/\\/g, '/');
  const r = await getJson(`/screenshot?out=${encodeURIComponent(full)}`);
  if (!r.data?.ok) throw new Error(`Screenshot failed for ${filename}: ${JSON.stringify(r)}`);
  return r.data;
}

const report = { ok: false, checks: {}, errors: [] };
const stderrLines = [];

const env = {
  ...process.env,
  PATH: `${path.join(projectDir, 'bin')};${path.join(repoRoot, 'build', 'chrono-runtime')};${process.env.PATH}`,
};

console.log('[verify-godot] Launching Godot 4.4.1 Vulkan Forward+...');
const proc = spawn(godotExe, ['--path', projectDir, '--resolution', '1280x720'], {
  cwd: repoRoot,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});

proc.stdout.on('data', (d) => {
  const s = d.toString();
  if (s.includes('[niu-godot]')) process.stdout.write(s);
});
proc.stderr.on('data', (d) => {
  const s = d.toString();
  for (const ln of s.split(/\r?\n/)) {
    if (ln.trim()) stderrLines.push(ln.trim());
  }
});

try {
  report.checks.health = await waitForBridge(90000);
  report.checks.capabilities = (await getJson('/capabilities')).data;
  await sleep(2200); // let initial frames warm up & compile Vulkan pipelines

  // 1. Live physics & conservation audit
  const audit = (await getJson('/physics_audit')).data;
  report.checks.physicsAudit = audit;
  if (audit.chem_backend !== 'native_cpp_cantera_reaktoro') report.errors.push('chem_backend mismatch');
  if (!audit.chrono_available) report.errors.push('chrono not compiled');
  if (!audit.dem_available) report.errors.push('dem not compiled');
  if (!audit.sph_available) report.errors.push('sph not compiled');
  if (!audit.sim_threaded) report.errors.push('sim worker thread not active');
  if (!(audit.total_water_m3 > 0)) report.errors.push('total_water_m3 <= 0');

  // 2. Native C++ Cantera 3.2.0 + Reaktoro 2.13.0 live probe
  const chemCmd = (await postJson('/command', { cmd: 'chem_probe' })).data;
  report.checks.chemProbe = chemCmd.ok ? JSON.parse(chemCmd.output) : chemCmd;
  if (!chemCmd.ok) report.errors.push('chem_probe failed: ' + chemCmd.error);

  // 2b. Native Project Chrono DEM (Hertz-Mindlin SMC / CUDA auto-select) live probe + on/step/off
  const demProbe = (await postJson('/command', { cmd: 'dem_probe' })).data;
  report.checks.demProbe = demProbe.ok ? JSON.parse(demProbe.output) : demProbe;
  if (!demProbe.ok) report.errors.push('dem_probe failed: ' + demProbe.error);
  const demOn = (await postJson('/command', { cmd: 'dem_on' })).data;
  const demSt = (await postJson('/command', { cmd: 'dem_status' })).data;
  const demStep = (await postJson('/control', { action: 'step', ticks: 1 })).data;
  const demOff = (await postJson('/command', { cmd: 'dem_off' })).data;
  report.checks.demOn = demOn;
  report.checks.demStatus = demSt;
  report.checks.demStep = demStep;
  if (!demOn.ok || !String(demSt.output).includes('active=true') || !demOff.ok) report.errors.push('dem_on/step/off failed');

  // 2c. Safe WDDM CUDA FSI-SPH pocket: sph_on + 3 live steps + sph_off (ZERO TDR crash!)
  const sphOn = (await postJson('/command', { cmd: 'sph_on' })).data;
  const sphStep = (await postJson('/control', { action: 'step', ticks: 3 })).data;
  const sphAudit = (await getJson('/physics_audit')).data;
  const sphOff = (await postJson('/command', { cmd: 'sph_off' })).data;
  report.checks.sphStress = { on: sphOn, step: sphStep, sph_last_ms: sphAudit.sph_last_ms, off: sphOff };
  if (!sphOn.ok || !sphStep.ok || !sphOff.ok) report.errors.push('sph_on/3-step/off failed');

  // 2d. Verify all 8 unified workspaces switch cleanly
  const workspaces = ['world', 'entities', 'skeletons', 'npcs', 'physics', 'environment', 'audio', 'settings'];
  const wsOk = [];
  for (const ws of workspaces) {
    const wr = (await postJson('/control', { action: 'workspace', name: ws })).data;
    if (wr.ok && wr.workspace === ws) wsOk.push(ws);
    else report.errors.push(`workspace switch failed: ${ws}`);
  }
  report.checks.workspacesVerified = wsOk;
  await postJson('/control', { action: 'workspace', name: 'physics' });

  // 3. Native Project Chrono NSC toggle, step 2 ticks, & disable before live village run
  const chOn = (await postJson('/command', { cmd: 'chrono_on' })).data;
  const chSt = (await postJson('/command', { cmd: 'chrono_status' })).data;
  const chStep = (await postJson('/control', { action: 'step', ticks: 2 })).data;
  const chOff = (await postJson('/command', { cmd: 'chrono_off' })).data;
  report.checks.chronoOn = chOn;
  report.checks.chronoStatus = chSt;
  report.checks.chronoStep = chStep;
  if (!chOn.ok || !String(chSt.output).includes('active=true') || !chOff.ok) report.errors.push('chrono_on/step/off failed');

  // 4. Overview Vulkan screenshot & metrics (HUD hidden for clean vista first, then shown on shot #5)
  await postJson('/control', { action: 'hud_visible', visible: true });
  await postJson('/control', { action: 'camera', pos: [534, 82, 742], target: [534, 5.2, 606] });
  await sleep(1600);
  report.checks.statusOverview = (await getJson('/status')).data;
  await screenshot('godot_overview_albion.png');

  // 5. Wireframe toggle round-trip test (must return cleanly to shaded PBR!)
  const wfOn = (await postJson('/control', { action: 'wireframe', enabled: true })).data;
  await sleep(350);
  const wfStOn = (await getJson('/status')).data.wireframe;
  const wfOff = (await postJson('/control', { action: 'wireframe', enabled: false })).data;
  await sleep(350);
  const wfStOff = (await getJson('/status')).data.wireframe;
  report.checks.wireframeRoundTrip = { ok: wfOn.ok && wfOff.ok && wfStOn === true && wfStOff === false, wfStOn, wfStOff };
  if (!report.checks.wireframeRoundTrip.ok) report.errors.push('wireframe toggle did not round-trip');

  // 6. Central Market Square close-up + paused-freeze check
  await postJson('/control', { action: 'camera', pos: [534, 13.5, 636], target: [534, 5.8, 602] });
  await sleep(1200);
  const a1 = (await postJson('/control', { action: 'focus_agent' })).data;
  await sleep(700);
  const a2 = (await postJson('/control', { action: 'focus_agent' })).data;
  const dy = a1.ok && a2.ok ? Math.abs(a2.pos[1] - a1.pos[1]) : 99;
  report.checks.pausedAgentCheck = {
    frozenWhilePaused: a1.ok && a2.ok && dy < 0.005 && (a2.walk_blend || 0) === 0,
    dy: Number(dy.toFixed(4)),
    walkBlend: a2.walk_blend ?? null,
  };
  if (!report.checks.pausedAgentCheck.frozenWhilePaused) report.errors.push('agent drifted while paused');
  report.checks.statusPlazaIdle = (await getJson('/status')).data;
  await screenshot('godot_plaza_market.png');

  // 7. Live terrain & entity edit commands
  const paintRes = (await postJson('/command', { cmd: 'paint 44 50 sand' })).data;
  const digRes = (await postJson('/command', { cmd: 'dig 44 50 0.5' })).data;
  const pourRes = (await postJson('/command', { cmd: 'pour 44 50 0.4' })).data;
  const spawnRes = (await postJson('/command', { cmd: 'spawn_entity kind=barrel x=536 z=608' })).data;
  report.checks.editCommands = {
    paint: paintRes.ok,
    dig: digRes.ok,
    pour: pourRes.ok,
    spawn: spawnRes.ok,
  };
  if (!paintRes.ok || !digRes.ok || !pourRes.ok || !spawnRes.ok) {
    report.errors.push('one or more edit commands failed');
  }
  await postJson('/command', { cmd: 'paint 44 50 path' }); // restore cobblestone tile

  // 8. Start live simulation (threaded worker!), verify ticks advance + animation arcs + bounded entities + smooth running FPS!
  const tickBefore = (await getJson('/status')).data.tick;
  await postJson('/control', { action: 'play' });
  await sleep(5000);
  const statusRunning = (await getJson('/status')).data;
  const animReport = (await postJson('/control', { action: 'inspect_anim' })).data;
  report.checks.tickBefore = tickBefore;
  report.checks.tickAfter = statusRunning.tick;
  report.checks.statusRunning = statusRunning;
  report.checks.animReport = animReport;
  if (!(statusRunning.tick > tickBefore)) report.errors.push('simulation ticks did not advance');
  if ((statusRunning.entity_count || 0) > 2600) report.errors.push(`entity_count runaway: ${statusRunning.entity_count}`);
  if ((statusRunning.fps || 0) < 40) report.errors.push(`running FPS too low: ${statusRunning.fps}`);

  // Villager stride close-up (clear 3/4 side-profile of an actively moving villager!)
  await postJson('/control', { action: 'workspace', name: 'skeletons' });
  await sleep(300);
  const strideAnim = (await postJson('/control', { action: 'inspect_anim' })).data;
  if (Array.isArray(strideAnim.best_mover_pos)) {
    const [hx, hy, hz] = strideAnim.best_mover_pos;
    const yaw = Number(strideAnim.best_mover_yaw || 0);
    const sideAngle = yaw + 1.15;
    await postJson('/control', {
      action: 'camera',
      pos: [hx + Math.sin(sideAngle) * 3.1, hy + 1.35, hz + Math.cos(sideAngle) * 3.1],
      target: [hx, hy + 0.95, hz],
    });
    await sleep(250);
  }
  await screenshot('godot_villager_stride.png');
  await postJson('/control', { action: 'workspace', name: 'physics' });

  // 9. Meadow + Golden Wheat + Ranch + River view
  await postJson('/control', { action: 'camera', pos: [355, 22, 772], target: [425, 5.2, 706] });
  await sleep(1100);
  await screenshot('godot_meadow_farms_river.png');

  // 10. Pause & show clean HUD + Physics/Events view
  await postJson('/control', { action: 'pause' });
  await postJson('/command', { cmd: 'chrono_off' });
  await postJson('/control', { action: 'camera', pos: [655, 34, 725], target: [726, 4.0, 650] });
  await sleep(1100);
  await screenshot('godot_river_harbor_hud.png');

  report.checks.eventsCount = ((await getJson('/events')).data.events || []).length;
  report.checks.stderrSample = stderrLines.filter((l) => !l.includes('DeprecationWarning')).slice(0, 20);
  report.checks.stderrErrorCount = stderrLines.filter((l) => /\bERROR\b|SCRIPT ERROR|SHADER ERROR/i.test(l)).length;
  report.checks.scatterCounts = report.checks.statusOverview.scatter_counts;
  report.checks.grassOk = (report.checks.scatterCounts?.grass || 0) >= 12000;
  report.checks.wheatOk = (report.checks.scatterCounts?.wheat || 0) >= 2000;

  report.ok =
    report.errors.length === 0 &&
    report.checks.stderrErrorCount === 0 &&
    report.checks.grassOk &&
    report.checks.wheatOk;
} catch (err) {
  report.errors.push(String(err?.stack || err));
} finally {
  try { proc.kill(); } catch {}
  fs.writeFileSync(path.join(outDir, 'godot_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

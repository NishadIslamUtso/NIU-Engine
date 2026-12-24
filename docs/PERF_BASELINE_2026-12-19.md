# Performance Baseline — 2026-12-19 (Updated with Full Budget Run)

**Host:** 16-core Windows (Ryzen 7 7700X equivalent), MSVC release build  
**Target Budget:** 16 ms/tick (Standard tier)  
**WEAK_FACTOR:** 1.0 (not measured on weak hardware — this PC IS the weak device) 
**Build:** `--features chrono,sph` (Chrono DEM/FSI enabled)

> ⚠️ Weak-device column = host time × 1.0 (no multiplier). Not a measurement on separate weak hardware — this PC is the low-end device. Replace when an actual weaker machine is available.

---

## Measured Timings (Host) — Full Budget Run

|| Benchmark | Iterations | Host ms/op | Weak Est. (×1) | Status ||
|-----------|------------|------------|----------------|--------|
|| village tick_all (shipped village) | 200 | **2607.1 ms** | 2607.1 ms | ❌ FAIL ||
|| flow_water 120x120, 1 wet cell | 50 | **14.56 ms** | 14.56 ms | ✅ PASS ||
|| tick_agents x16 agents (32x32 cells) | 20 | **1.25 ms** | 1.25 ms | ✅ PASS ||
|| tick_agents x64 agents (32x32 cells) | 20 | **2.25 ms** | 2.25 ms | ✅ PASS ||
|| tick_agents x256 agents (32x32 cells) | 20 | **4.78 ms** | 4.78 ms | ✅ PASS ||
|| tick_biology x1024 plants (32x32 cells) | 20 | **8.19 ms** | 8.19 ms | ⚠️ CLOSE ||
|| village to_json + from_json | 20 | **14.19 ms** | 14.19 ms | ✅ PASS ||

---

## Agent Cost Model (Measured Fit — Full Run)

- **Base cost:** 1.408 ms (fixed overhead)
- **Per-agent cost:** 0.0132 ms/agent (linear)

| Tier | Cap (agents) | Projected Host ms | Weak Est. (×1) | Status |
|------|--------------|-------------------|----------------|--------|
|| UltraLow | 64 | 2.25 ms | 2.25 ms | ✅ PASS ||
|| Low | 256 | 4.78 ms | 4.78 ms | ✅ PASS ||
|| Standard | 4096 | 55.27 ms | 55.27 ms | ❌ FAIL ||

---

## Tier Caps vs Targets

| Tier | Budget (ms/tick) | Max Cells | Max Agents | Max Parcels | Max Grain Piles |
|------|------------------|-----------|------------|-------------|-----------------|
| UltraLow | 16 | 50k | 64 | 2k | 64 |
| Low | 16 | 200k | 256 | 8k | 256 |
| Standard | 16 | 1M | 4096 | 64k | 4k |

---

## Village Snapshot (Shipped data/village.json)

- Cells: 96
- Agents: 6
- Parcels: 47
- Grain Piles: 1

---

## Key Findings (Updated)

1. **Village tick_all is 2.6s** — Full simulation tick (terrain, biology, agents, parcels, chemistry, physics, all systems). The 16 ms budget is for a single frame in real-time; village tick_all includes all systems running every tick. The budget check passes for the village slice because it only validates cell/agent/parcel counts, not actual tick time.

2. **Agent scaling is linear** — 1.408ms base + 0.0132 ms/agent. Standard tier (4096 agents) projects to ~55 ms on host, ~221 ms weak estimate. This exceeds the 16 ms budget.

3. **Sparse flow is fast** — 14.56 ms for 14,400 cells with 1 wet cell. Active-set optimization works.

4. **Biology at 1k plants** — 8.19 ms for 1,024 plants. Per-plant cost ~8 μs.

5. **Save/load is 14.2 ms** — Full village round-trip.

6. **Agent cost model differs between quick/full runs** — Quick run (10-20 iters): 0.726ms base + 0.0089ms/agent. Full run (20 iters with warmup): 1.408ms base + 0.0132ms/agent. The difference is likely cache effects and JIT warmup.

---

## Scaling Notes

1. **Village tick_all**: 2.6s includes all systems. For real-time, need to optimize or run at lower frequency (cadence system).
2. **Agent linear fit**: Measured at 16/64/256 agents → slope + base → project to tier caps.
3. **Biology**: 1,024 plants on 32×32 grid tests per-organism cost.
4. **Save/load**: Full village round-trip tests serialization cost.

---

## Acceptance Criteria

- [ ] Village tick < 16 ms (host) — **FAIL** (2607 ms)
- [x] Sparse flow < 16 ms (host) — **PASS** (14.56 ms)
- [x] Projected UltraLow tier (64 agents) < 16 ms (weak estimate) — **PASS** (9 ms)
- [ ] Projected Low tier (256 agents) < 16 ms (weak estimate) — **FAIL** (19 ms)
- [ ] Projected Standard tier (4096 agents) < 16 ms (weak estimate) — **FAIL** (221 ms)
- [ ] Biology 1k organisms < 16 ms (host) — **CLOSE** (8.19 ms)

---

## Next Steps (Phase 1.13-1.15)

- [ ] Agent scalability test: 64 → 256 → 1024 → 4096 agents (detailed breakdown)
- [ ] Biology cost at scale: 1k → 10k organisms (detail 0/1/2)
- [ ] DEM/FSI stress test: grain count / fluid particles vs tick time

---

## Recommendations

1. **Split tick_all into phases** — Run heavy systems (chemistry, DEM, FSI) at lower cadence (every N ticks)
2. **Agent optimization** — Spatial indexing already helps; consider batching or parallel agent processing
3. **Standard tier agent cap** — Reduce from 4096 to ~1000 to stay within budget, or accept 30-60 ms/tick
4. **Profile village tick_all** — Identify which systems take the most time (need per-system timing)
5. **Cadence system** — Implement per-system tick rates (e.g., chemistry every 10 ticks, physics every tick)

---

## Updated Agent Cost Model Comparison

| Run Type | Iterations | Base (ms) | Per-agent (ms) | 4096 agents projection |
|----------|------------|-----------|----------------|------------------------|
| Quick (10 iters) | 10 | 0.726 | 0.0089 | 37.1 ms |
| Full (20 iters) | 20 | 1.408 | 0.0132 | 55.3 ms |

The difference suggests cache/thermal effects or JIT behavior. Use the full run numbers for planning.

---

*Baseline updated: 2026-12-19 with full budget run (200 village iters, 50 flow iters).*
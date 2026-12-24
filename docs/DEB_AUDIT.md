> **Historical audit snapshot (2026-12-11).** This document records the DEB/Madingley parameter audit as it stood at that date. All changes listed below have been applied to `data/species.json` and `SpeciesDef`. Current parameter values live in the shipped data files; this file is kept for provenance only.

# DEB / Madingley parameter audit (2026-12-11)

> Update note (2026-12-16): the per-species literature pass for all 18
> shipped species is tracked in `PLAN.md`. Values below remain the audited
> baseline.

Audit of `data/species.json` + `SpeciesDef` defaults and the
`SpeciesDef::deb_derived` scaling formulas against the primary literature.
Verdicts: **keep** (literature-consistent), **adjust** (changed, with
reason), **calibration gap** (documented, deliberately not forced).

## Sources

- Kooijman, S.A.L.M. (2010). *Dynamic energy budget theory restores
  coherence in biology.* Phil. Trans. R. Soc. B 365. DOI 10.1098/rstb.2010.0166
  (PMC2981977). Standard DEB parameter set: surface/volume-specific
  maintenance $[p_M]$, $\{p_T\}$, growth costs $[E_G]$, energy conductance
  $\dot v$, allocation fraction $\kappa$, reproduction efficiency
  $\kappa_R$, maturity thresholds $E_H^b$, $E_H^p$; Kleiber's law as an
  emergent property ($\alpha \in [2/3, 1]$ across taxa, canonical 0.75).
- Kooijman (2008). *From empirical patterns to theory: a formal metabolic
  theory of life.* J. Exp. Biol. (PMC2606805). Maintenance rate coefficient
  $k_M = [p_M]/[E_G]$; inverse von Bertalanffy growth rate grows linearly
  with ultimate length, so $k_M$ declines with size/lifespan — the basis
  for our $-1/4$ scaling exponents in `deb_derived`.
- Williams et al. (2014). *Emergent Global Patterns of Ecosystem Structure
  and Function from a Mechanistic General Ecosystem Model* (Madingley).
  PLOS Biology, DOI 10.1371/journal.pbio.1001841. Heterotroph metabolism
  $\propto M^{0.75}$-class allometry; reproduction allocated from surplus
  above maturity mass; **assimilation efficiencies: herbivores 60–70%,
  omnivores 60–70%, predators 60–80%** (Fig. S10 sensitivity experiments:
  "herbivore assimilation efficiency reduced to 20% (from 60–70%
  omnivore–herbivore)"; "from 60–80% omnivore–carnivore").
- Representative fitted DEB parameter sets (e.g. PMC5875804 Table 1):
  energy investment ratio $g \approx 0.71$, $\kappa \approx 0.74$ soma
  fraction, somatic maintenance coefficient $\approx 0.0014\,\mathrm{d}^{-1}$
  for the fitted (small) species — strongly species-specific, not universal.

## Parameter-by-parameter verdicts

| Our field | DEB/Madingley analogue | Literature | Ours | Verdict |
|---|---|---|---|---|
| `maint_exponent` (animals) 0.75 | Kleiber exponent (emergent in DEB) | 0.66–1.0, canonical 0.75 | 0.75 | **Keep** |
| `maint_exponent` (plant) 1.0 | Autotroph maintenance ∝ mass (Madingley plant C-balance) | mass-proportional growth/maintenance respiration | 1.0 | **Keep** |
| `assim_efficiency` (grazer) | Madingley herbivore assimilation efficiency | 0.60–0.70 | 0.60 → **0.65** | **Adjust** to range midpoint |
| `growth_frac` 0.5 | $\kappa$-like allocation of surplus energy | DEB $\kappa \approx 0.7$–0.8 of *mobilized* flux to soma | 0.5 of *surplus above reserve target* | **Keep** — different accounting point (our surplus already nets maintenance; reproduction draws separately, Madingley-style). Not a forced match. |
| `reserve_fraction` 0.3 | Scaled reserve density $e$ / max reserve density $[E_m]$ relative to structure | $e = f$ (functional response) at equilibrium, 0–1 | 0.3 buffer before growth/breeding | **Keep** — analogue, species-specific in DEB too |
| Breeding economics (`breed_cost_*` → `offspring_*`) | $\kappa_R$ reproduction efficiency | $\approx$0.95 in energy units | 0.3/0.5 = 0.6 in *arbitrary* energy units | **Calibration gap** — engine energy units are not joules; forcing 0.95 would silently rescale every fixture. Documented, left as-is. |
| `bite_fraction`/`bite_cap` | Madingley attack/handling rates | species- and site-specific, no universal value | 0.25 / 0.15·dt | **Keep (tuned)** — declared site-specific |
| `lifespan` | $E_H^p$ maturation + Weibull/Gompertz ageing | species-specific | plant 20000, grazer 6000, insect-cohort 2000 ticks | **Keep**, with declared time interpretation below |
| `deb_derived` scaling $life^{-1/4} \cdot mature^{-1/4}$ | $k_M=[p_M]/[E_G]$ declining with size/lifespan (Kooijman 2008/2010) | monotonic decline, roughly quarter-power over fitted ranges | $-1/4$ exponents, calibrated to reference species | **Keep** — heuristic in the literature's direction, anchored at the two reference species |

## Time-unit declaration

The engine tick has no declared physical duration. For biology narrative
we interpret **1 tick ≙ 1 day** in `tick_biology` terms: grazer lifespan
6000 d ≈ 16 yr (large herbivore, plausible), plant 20000 d ≈ 55 yr
(perennial, plausible), insect *cohort* 2000 d is a population-cohort
persistence, not an individual lifespan (Madingley cohorts likewise are
population units). Agent ageing (human scale) uses its own tick constants
and is outside this audit's scope.

## Changes applied by this audit

1. Grazer `assim_efficiency` 0.60 → 0.65 in `data/species.json` and in
   `SpeciesDef::grazer()` (Madingley herbivore range midpoint). Effect:
   grazers gain ~8% more energy per bite; starvation fixtures (unfed) are
   unaffected, fed fixtures gain margin.
2. `SpeciesDef` doc comment updated from "Numbers still tuned, not audited"
   to point at this document.

Everything else is unchanged, deliberately: the remaining values are either
literature-consistent as analogues, site-specific by nature, or blocked on
an energy-unit calibration (joules) that the engine does not yet carry.

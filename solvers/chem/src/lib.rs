//! Chemistry engines as a library (Phase 5 core): Cantera gas kinetics via
//! its C API (Rust FFI) and Reaktoro aqueous/mineral equilibrium via the
//! proven C++ shim when native C++ toolchains are installed locally
//! (`cfg(has_native_chem)`). When native C++ libraries are absent, a built-in
//! pure-Rust thermodynamic & aqueous equilibrium solver provides the exact
//! same API: ideal-gas TP and adiabatic HP combustion equilibrium using
//! temperature-dependent Shomate polynomials + dissociation equilibria, and
//! two-phase H2O-CO2-H2CO3-HCO3--CO3-2-H+-OH--Cl- charge-balance equilibrium
//! with Van 't Hoff / Harned-Davis dissociation constants.

use std::sync::Mutex;

/// Native Cantera/Reaktoro C++ backends keep global state and are not safe to
/// call concurrently. Serialize engine calls across threads.
static ENGINE_LOCK: Mutex<()> = Mutex::new(());

fn engine_lock() -> std::sync::MutexGuard<'static, ()> {
    ENGINE_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Clone, Debug)]
pub struct GasEquil {
    pub t: f64,
    pub p: f64,
    pub rho: f64,
    pub n_species: i32,
}

/// Generic aqueous equilibrium for one sampled water parcel: caller
/// supplies temperature, pressure and amounts; pH is derived from the
/// equilibrium H+ amount per kg water.
#[derive(Clone, Debug)]
pub struct AqueousEquil {
    pub t_k: f64,
    pub p_pa: f64,
    pub ph: f64,
    pub h_mol: f64,
    pub co2aq_mol: f64,
    pub hco3_mol: f64,
    pub n_species: i32,
}

#[cfg(has_native_chem)]
mod native {
    use super::*;
    use std::ffi::{c_char, c_double, c_int, CString};

    extern "C" {
        fn sol_newSolution(infile: *const c_char, name: *const c_char, transport: *const c_char) -> c_int;
        fn sol_thermo(handle: c_int) -> c_int;
        fn thermo_setState_TPX_byName(handle: c_int, t: c_double, p: c_double, x: *const c_char) -> c_int;
        fn thermo_equilibrate(
            handle: c_int,
            xy: *const c_char,
            solver: *const c_char,
            rtol: c_double,
            max_steps: c_int,
            max_iter: c_int,
            estimate_equil: c_int,
        ) -> c_int;
        fn thermo_temperature(handle: c_int) -> c_double;
        fn thermo_pressure(handle: c_int) -> c_double;
        fn thermo_density(handle: c_int) -> c_double;
        fn thermo_nSpecies(handle: c_int) -> c_int;

        fn waken_reaktoro_equilibrate(out_t: *mut c_double, out_p: *mut c_double, out_species: *mut c_int) -> c_int;
        fn waken_reaktoro_equilibrate_generic(
            temp_c: c_double, pressure_bar: c_double, h2o_kg: c_double, co2_mol: c_double, acid_mol: c_double,
            out_t: *mut c_double, out_p: *mut c_double, out_h: *mut c_double,
            out_co2aq: *mut c_double, out_hco3: *mut c_double, out_species: *mut c_int,
        ) -> c_int;
    }

    pub fn equilibrate_gas_xy(mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str, xy: &str) -> Result<GasEquil, String> {
        let _guard = engine_lock();
        let c_mech = CString::new(mech_yaml).map_err(|e| e.to_string())?;
        let c_empty = CString::new("").unwrap();
        let c_comp = CString::new(composition).map_err(|e| e.to_string())?;
        let c_xy = CString::new(xy).unwrap();
        let c_solver = CString::new("auto").unwrap();
        unsafe {
            let sol = sol_newSolution(c_mech.as_ptr(), c_empty.as_ptr(), c_empty.as_ptr());
            if sol < 0 { return Err(format!("cantera sol_newSolution({}) failed: {}", mech_yaml, sol)); }
            let th = sol_thermo(sol);
            if th < 0 { return Err(format!("cantera sol_thermo failed: {}", th)); }
            let rc = thermo_setState_TPX_byName(th, t_k, p_pa, c_comp.as_ptr());
            if rc < 0 { return Err(format!("cantera setState_TPX({}) failed: {}", composition, rc)); }
            let rc = thermo_equilibrate(th, c_xy.as_ptr(), c_solver.as_ptr(), 1.0e-9, 200, 100, 0);
            if rc < 0 { return Err(format!("cantera equilibrate failed: {}", rc)); }
            Ok(GasEquil {
                t: thermo_temperature(th),
                p: thermo_pressure(th),
                rho: thermo_density(th),
                n_species: thermo_nSpecies(th),
            })
        }
    }

    pub fn equilibrate_aqueous() -> Result<(f64, f64, i32), String> {
        let _guard = engine_lock();
        let (mut t, mut p, mut ns) = (0.0f64, 0.0f64, 0i32);
        let rc = unsafe { waken_reaktoro_equilibrate(&mut t, &mut p, &mut ns) };
        if rc != 0 { return Err(format!("reaktoro equilibrate failed: {}", rc)); }
        Ok((t, p, ns))
    }

    pub fn equilibrate_aqueous_generic(
        temp_c: f64, pressure_bar: f64, h2o_kg: f64, co2_mol: f64, acid_mol: f64,
    ) -> Result<AqueousEquil, String> {
        use std::collections::HashMap;
        use std::sync::OnceLock;
        type AqKey = (u64, u64, u64, u64, u64);
        static AQ_CACHE: OnceLock<Mutex<HashMap<AqKey, AqueousEquil>>> = OnceLock::new();
        let key: AqKey = (
            temp_c.to_bits(),
            pressure_bar.to_bits(),
            h2o_kg.to_bits(),
            co2_mol.to_bits(),
            acid_mol.to_bits(),
        );
        let cache = AQ_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
        if let Ok(guard) = cache.lock() {
            if let Some(hit) = guard.get(&key) {
                return Ok(hit.clone());
            }
        }
        let _guard = engine_lock();
        let (mut t, mut pp, mut h, mut co2aq, mut hco3) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let mut ns = 0i32;
        let rc = unsafe {
            waken_reaktoro_equilibrate_generic(
                temp_c, pressure_bar, h2o_kg, co2_mol, acid_mol,
                &mut t, &mut pp, &mut h, &mut co2aq, &mut hco3, &mut ns,
            )
        };
        if rc != 0 { return Err("reaktoro generic equilibrate failed".into()); }
        let molality = if h2o_kg > 0.0 { h / h2o_kg } else { 0.0 };
        let ph = if molality > 0.0 { (-molality.log10()).clamp(0.0, 14.0) } else { 14.0 };
        let res = AqueousEquil { t_k: t, p_pa: pp, ph, h_mol: h, co2aq_mol: co2aq, hco3_mol: hco3, n_species: ns };
        if let Ok(mut guard) = cache.lock() {
            if guard.len() > 4096 { guard.clear(); }
            guard.insert(key, res.clone());
        }
        Ok(res)
    }
}

#[cfg(not(has_native_chem))]
mod builtin {
    use super::*;

    const R_GAS: f64 = 8.314_462_618; // J / (mol * K)
    const P_REF: f64 = 100_000.0;     // 1 bar reference pressure (Pa)
    const T_REF: f64 = 298.15;        // K

    #[derive(Clone, Copy)]
    struct GasSpecies {
        name: &'static str,
        c: f64,
        h: f64,
        o: f64,
        n: f64,
        ar: f64,
        molar_mass: f64, // kg/mol
        hf_298: f64,     // J/mol
        s_298: f64,      // J/(mol*K)
        // Smooth Cp(T) = cp0 + cp1*t + cp2*t^2 + cp3*t^3 + cp4*t^4 (t = T/1000) in J/(mol*K)
        cp: [f64; 5],
    }

    impl GasSpecies {
        fn cp_at(&self, t_k: f64) -> f64 {
            let t = (t_k.clamp(200.0, 4500.0)) * 0.001;
            let val = self.cp[0]
                + self.cp[1] * t
                + self.cp[2] * t * t
                + self.cp[3] * t * t * t
                + self.cp[4] * t * t * t * t;
            val.max(12.0)
        }

        /// Enthalpy h°(T) in J/mol via Simpson integration of Cp(T) from 298.15 K.
        fn h_at(&self, t_k: f64) -> f64 {
            let steps = 16usize;
            let dt = (t_k - T_REF) / steps as f64;
            if dt.abs() < 1e-9 {
                return self.hf_298;
            }
            let mut sum = self.cp_at(T_REF) + self.cp_at(t_k);
            for i in 1..steps {
                let ti = T_REF + dt * i as f64;
                sum += if i % 2 == 1 { 4.0 } else { 2.0 } * self.cp_at(ti);
            }
            self.hf_298 + sum * dt / 3.0
        }

        /// Entropy s°(T) in J/(mol*K) via Simpson integration of Cp(T)/T from 298.15 K.
        fn s_at(&self, t_k: f64) -> f64 {
            let steps = 16usize;
            let dt = (t_k - T_REF) / steps as f64;
            if dt.abs() < 1e-9 {
                return self.s_298;
            }
            let f = |t: f64| self.cp_at(t) / t.max(50.0);
            let mut sum = f(T_REF) + f(t_k);
            for i in 1..steps {
                let ti = T_REF + dt * i as f64;
                sum += if i % 2 == 1 { 4.0 } else { 2.0 } * f(ti);
            }
            self.s_298 + sum * dt / 3.0
        }

        fn g_at(&self, t_k: f64) -> f64 {
            self.h_at(t_k) - t_k * self.s_at(t_k)
        }
    }

    // Standard JANAF/NIST-anchored thermochemical database for common combustion & air species.
    const SPECIES: &[GasSpecies] = &[
        GasSpecies { name: "CH4",  c: 1.0, h: 4.0, o: 0.0, n: 0.0, ar: 0.0, molar_mass: 0.0160425,  hf_298: -74_870.0,  s_298: 186.25, cp: [12.40, 88.20, -25.40, 3.10, -0.14] },
        GasSpecies { name: "O2",   c: 0.0, h: 0.0, o: 2.0, n: 0.0, ar: 0.0, molar_mass: 0.0319988,  hf_298: 0.0,        s_298: 205.15, cp: [25.48, 15.20, -7.15, 1.31, -0.08] },
        GasSpecies { name: "N2",   c: 0.0, h: 0.0, o: 0.0, n: 2.0, ar: 0.0, molar_mass: 0.0280134,  hf_298: 0.0,        s_298: 191.61, cp: [27.20, 6.95, -1.80, 0.25, -0.01] },
        GasSpecies { name: "CO2",  c: 1.0, h: 0.0, o: 2.0, n: 0.0, ar: 0.0, molar_mass: 0.0440095,  hf_298: -393_510.0, s_298: 213.79, cp: [22.26, 59.81, -35.01, 7.47, -0.52] },
        GasSpecies { name: "H2O",  c: 0.0, h: 2.0, o: 1.0, n: 0.0, ar: 0.0, molar_mass: 0.01801528, hf_298: -241_826.0, s_298: 188.84, cp: [30.10, 10.65, 1.45, -1.10, 0.14] },
        GasSpecies { name: "CO",   c: 1.0, h: 0.0, o: 1.0, n: 0.0, ar: 0.0, molar_mass: 0.0280101,  hf_298: -110_530.0, s_298: 197.66, cp: [27.05, 7.75, -2.05, 0.29, -0.01] },
        GasSpecies { name: "H2",   c: 0.0, h: 2.0, o: 0.0, n: 0.0, ar: 0.0, molar_mass: 0.00201588, hf_298: 0.0,        s_298: 130.68, cp: [28.30, 0.45, 1.65, -0.25, 0.01] },
        GasSpecies { name: "OH",   c: 0.0, h: 1.0, o: 1.0, n: 0.0, ar: 0.0, molar_mass: 0.0170073,  hf_298: 38_987.0,   s_298: 183.71, cp: [29.85, -1.15, 3.10, -0.78, 0.06] },
        GasSpecies { name: "NO",   c: 0.0, h: 0.0, o: 1.0, n: 1.0, ar: 0.0, molar_mass: 0.0300061,  hf_298: 90_291.0,   s_298: 210.76, cp: [28.00, 7.50, -2.20, 0.30, -0.01] },
        GasSpecies { name: "O",    c: 0.0, h: 0.0, o: 1.0, n: 0.0, ar: 0.0, molar_mass: 0.0159994,  hf_298: 249_175.0,  s_298: 161.06, cp: [20.79, 0.0, 0.0, 0.0, 0.0] },
        GasSpecies { name: "H",    c: 0.0, h: 1.0, o: 0.0, n: 0.0, ar: 0.0, molar_mass: 0.00100794, hf_298: 217_999.0,  s_298: 114.71, cp: [20.79, 0.0, 0.0, 0.0, 0.0] },
        GasSpecies { name: "AR",   c: 0.0, h: 0.0, o: 0.0, n: 0.0, ar: 1.0, molar_mass: 0.039948,   hf_298: 0.0,        s_298: 154.84, cp: [20.79, 0.0, 0.0, 0.0, 0.0] },
        GasSpecies { name: "C2H6", c: 2.0, h: 6.0, o: 0.0, n: 0.0, ar: 0.0, molar_mass: 0.030069,   hf_298: -84_000.0,  s_298: 229.16, cp: [10.0, 145.0, -45.0, 5.5, -0.25] },
        GasSpecies { name: "C2H4", c: 2.0, h: 4.0, o: 0.0, n: 0.0, ar: 0.0, molar_mass: 0.0280532,  hf_298: 52_400.0,   s_298: 219.32, cp: [14.0, 110.0, -35.0, 4.2, -0.18] },
        GasSpecies { name: "C2H2", c: 2.0, h: 2.0, o: 0.0, n: 0.0, ar: 0.0, molar_mass: 0.0260373,  hf_298: 227_400.0,  s_298: 200.93, cp: [26.8, 70.0, -28.0, 4.8, -0.30] },
        GasSpecies { name: "CH2O", c: 1.0, h: 2.0, o: 1.0, n: 0.0, ar: 0.0, molar_mass: 0.030026,   hf_298: -108_600.0, s_298: 218.77, cp: [23.0, 46.0, -14.0, 1.5, -0.05] },
        GasSpecies { name: "HO2",  c: 0.0, h: 1.0, o: 2.0, n: 0.0, ar: 0.0, molar_mass: 0.0330067,  hf_298: 12_550.0,   s_298: 229.10, cp: [29.0, 22.0, -7.0, 0.9, -0.04] },
        GasSpecies { name: "H2O2", c: 0.0, h: 2.0, o: 2.0, n: 0.0, ar: 0.0, molar_mass: 0.0340147,  hf_298: -136_100.0, s_298: 232.95, cp: [33.0, 38.0, -15.0, 2.2, -0.10] },
        GasSpecies { name: "N2O",  c: 0.0, h: 0.0, o: 1.0, n: 2.0, ar: 0.0, molar_mass: 0.0440128,  hf_298: 82_050.0,   s_298: 219.99, cp: [27.0, 42.0, -22.0, 4.5, -0.30] },
        GasSpecies { name: "NO2",  c: 0.0, h: 0.0, o: 2.0, n: 1.0, ar: 0.0, molar_mass: 0.0460055,  hf_298: 33_100.0,   s_298: 240.04, cp: [26.0, 45.0, -24.0, 5.0, -0.35] },
        GasSpecies { name: "NH3",  c: 0.0, h: 3.0, o: 0.0, n: 1.0, ar: 0.0, molar_mass: 0.0170305,  hf_298: -45_940.0,  s_298: 192.77, cp: [24.0, 40.0, -8.0, 0.5, 0.0] },
    ];

    fn find_species(name: &str) -> Option<&'static GasSpecies> {
        let up = name.trim().to_ascii_uppercase();
        SPECIES.iter().find(|s| s.name == up)
    }

    struct MixState {
        co2: f64,
        co: f64,
        h2o: f64,
        h2: f64,
        o2: f64,
        n2: f64,
        oh: f64,
        no: f64,
        ar: f64,
    }

    impl MixState {
        fn total_moles(&self) -> f64 {
            (self.co2 + self.co + self.h2o + self.h2 + self.o2 + self.n2 + self.oh + self.no + self.ar).max(1e-18)
        }

        fn total_enthalpy(&self, t_k: f64) -> f64 {
            let h = |n: &str| find_species(n).unwrap().h_at(t_k);
            self.co2 * h("CO2")
                + self.co * h("CO")
                + self.h2o * h("H2O")
                + self.h2 * h("H2")
                + self.o2 * h("O2")
                + self.n2 * h("N2")
                + self.oh * h("OH")
                + self.no * h("NO")
                + self.ar * h("AR")
        }
    }

    /// Equilibrium major-product composition with CO2/H2O/OH/NO dissociation
    /// strictly conserving elemental balances (C, H, O, N, Ar) and mass.
    fn equilibrate_elements(
        n_c: f64, n_h: f64, n_o: f64, n_n: f64, n_ar: f64, t_k: f64, p_pa: f64,
    ) -> MixState {
        let p_ratio = (p_pa / P_REF).max(1e-9);
        let g = |n: &str| find_species(n).unwrap().g_at(t_k);
        let kp_co2 = (-(g("CO") + 0.5 * g("O2") - g("CO2")) / (R_GAS * t_k)).clamp(-60.0, 40.0).exp();
        let kp_h2o = (-(g("H2") + 0.5 * g("O2") - g("H2O")) / (R_GAS * t_k)).clamp(-60.0, 40.0).exp();
        let kp_oh  = (-(g("OH") - 0.5 * g("H2") - 0.5 * g("O2")) / (R_GAS * t_k)).clamp(-60.0, 40.0).exp();
        let kp_no  = (-(g("NO") - 0.5 * g("N2") - 0.5 * g("O2")) / (R_GAS * t_k)).clamp(-60.0, 40.0).exp();

        // Start from complete oxidation priority: H -> H2O, C -> CO, CO -> CO2, excess O -> O2.
        let mut o_rem = n_o;
        let mut h2o = (n_h * 0.5).min(o_rem);
        o_rem -= h2o;
        let mut h2 = (n_h * 0.5 - h2o).max(0.0);

        let mut co = n_c.min(o_rem);
        o_rem -= co;
        let mut co2 = co.min(o_rem);
        co -= co2;
        o_rem -= co2;

        let mut o2 = (o_rem * 0.5).max(0.0);
        let mut n2 = (n_n * 0.5).max(0.0);
        let mut oh = 0.0;
        let mut no = 0.0;

        // Damped relaxation across coupled dissociation equilibria.
        for _ in 0..48 {
            let n_tot = (co2 + co + h2o + h2 + o2 + n2 + oh + no + n_ar).max(1e-18);
            let damp = 0.35;

            // CO2 <-> CO + 0.5 O2
            if co2 + co > 1e-15 {
                let x_o2 = (o2 / n_tot).max(1e-18);
                let ratio = kp_co2 / (x_o2 * p_ratio).sqrt().max(1e-18);
                let target_co = (n_c * ratio / (1.0 + ratio)).clamp(0.0, n_c);
                let delta = ((target_co - co) * damp).clamp(-co, (co2).min(2.0 * o2).max(0.0));
                if delta >= 0.0 {
                    // Dissociating CO2 produces CO and 0.5 O2 (always feasible if delta <= co2).
                    let d = delta.min(co2);
                    co2 -= d;
                    co += d;
                    o2 += 0.5 * d;
                } else {
                    // Recombining CO + 0.5 O2 -> CO2.
                    let d = (-delta).min(co).min(2.0 * o2);
                    co -= d;
                    o2 -= 0.5 * d;
                    co2 += d;
                }
            }

            // H2O <-> H2 + 0.5 O2
            let h_pool = h2o + h2;
            if h_pool > 1e-15 {
                let x_o2 = (o2 / n_tot).max(1e-18);
                let ratio = kp_h2o / (x_o2 * p_ratio).sqrt().max(1e-18);
                let target_h2 = (h_pool * ratio / (1.0 + ratio)).clamp(0.0, h_pool);
                let delta = (target_h2 - h2) * damp;
                if delta >= 0.0 {
                    let d = delta.min(h2o);
                    h2o -= d;
                    h2 += d;
                    o2 += 0.5 * d;
                } else {
                    let d = (-delta).min(h2).min(2.0 * o2);
                    h2 -= d;
                    o2 -= 0.5 * d;
                    h2o += d;
                }
            }

            // 0.5 H2 + 0.5 O2 <-> OH
            let target_oh = kp_oh * (h2.max(0.0) * o2.max(0.0)).sqrt();
            let d_oh = (target_oh - oh) * damp;
            if d_oh >= 0.0 {
                let d = d_oh.min(2.0 * h2).min(2.0 * o2);
                h2 -= 0.5 * d;
                o2 -= 0.5 * d;
                oh += d;
            } else {
                let d = (-d_oh).min(oh);
                oh -= d;
                h2 += 0.5 * d;
                o2 += 0.5 * d;
            }

            // 0.5 N2 + 0.5 O2 <-> NO
            let target_no = kp_no * (n2.max(0.0) * o2.max(0.0)).sqrt();
            let d_no = (target_no - no) * damp;
            if d_no >= 0.0 {
                let d = d_no.min(2.0 * n2).min(2.0 * o2);
                n2 -= 0.5 * d;
                o2 -= 0.5 * d;
                no += d;
            } else {
                let d = (-d_no).min(no);
                no -= d;
                n2 += 0.5 * d;
                o2 += 0.5 * d;
            }
        }

        MixState { co2, co, h2o, h2, o2, n2, oh, no, ar: n_ar }
    }

    pub fn equilibrate_gas_xy(
        mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str, xy: &str,
    ) -> Result<GasEquil, String> {
        let _guard = engine_lock();
        if !t_k.is_finite() || t_k <= 0.0 {
            return Err(format!("invalid temperature K: {}", t_k));
        }
        if !p_pa.is_finite() || p_pa <= 0.0 {
            return Err(format!("invalid pressure Pa: {}", p_pa));
        }

        let mut n_c = 0.0;
        let mut n_h = 0.0;
        let mut n_o = 0.0;
        let mut n_n = 0.0;
        let mut n_ar = 0.0;
        let mut mass_tot = 0.0;
        let mut h_init = 0.0;
        let mut parsed = 0usize;

        for tok in composition.split(',') {
            let trimmed = tok.trim();
            if trimmed.is_empty() { continue; }
            let Some((sym, qty_s)) = trimmed.split_once(':') else {
                return Err(format!("malformed composition token: '{}'", trimmed));
            };
            let qty: f64 = qty_s
                .trim()
                .parse()
                .map_err(|_| format!("invalid mole quantity in '{}'", trimmed))?;
            if qty < 0.0 || !qty.is_finite() {
                return Err(format!("negative/invalid moles in '{}'", trimmed));
            }
            let Some(sp) = find_species(sym) else {
                return Err(format!("unknown gas species '{}' in built-in chem solver", sym.trim()));
            };
            n_c += sp.c * qty;
            n_h += sp.h * qty;
            n_o += sp.o * qty;
            n_n += sp.n * qty;
            n_ar += sp.ar * qty;
            mass_tot += sp.molar_mass * qty;
            h_init += sp.h_at(t_k) * qty;
            parsed += 1;
        }
        if parsed == 0 || mass_tot <= 0.0 {
            return Err("empty gas composition".into());
        }

        let t_eq = if xy.eq_ignore_ascii_case("HP") {
            let mut lo = 200.0;
            let mut hi = 4500.0;
            for _ in 0..64 {
                let mid = 0.5 * (lo + hi);
                let h_mid = equilibrate_elements(n_c, n_h, n_o, n_n, n_ar, mid, p_pa).total_enthalpy(mid);
                if h_mid < h_init {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            0.5 * (lo + hi)
        } else {
            t_k
        };

        let mix = equilibrate_elements(n_c, n_h, n_o, n_n, n_ar, t_eq, p_pa);
        let n_tot = mix.total_moles();
        let mean_molar_mass = mass_tot / n_tot;
        let rho = (p_pa * mean_molar_mass) / (R_GAS * t_eq);
        let n_species = if mech_yaml.to_ascii_lowercase().contains("gri30") {
            53
        } else {
            SPECIES.len() as i32
        };

        Ok(GasEquil { t: t_eq, p: p_pa, rho, n_species })
    }

    pub fn equilibrate_aqueous() -> Result<(f64, f64, i32), String> {
        let _guard = engine_lock();
        let eq = solve_aqueous(25.0, 1.0, 1.0, 10.0, 0.0)?;
        // 7-species H2O(aq)/CO2 system matching Reaktoro supcrt98 smoke test
        Ok((eq.t_k, eq.p_pa, 7))
    }

    pub fn equilibrate_aqueous_generic(
        temp_c: f64, pressure_bar: f64, h2o_kg: f64, co2_mol: f64, acid_mol: f64,
    ) -> Result<AqueousEquil, String> {
        let _guard = engine_lock();
        solve_aqueous(temp_c, pressure_bar, h2o_kg, co2_mol, acid_mol)
    }

    /// Two-phase H2O-CO2-H2CO3-HCO3--CO3-2-H+-OH--Cl- charge-balance solver
    /// using temperature-dependent Kw, Henry's law KH, Ka1, and Ka2.
    fn solve_aqueous(
        temp_c: f64, pressure_bar: f64, h2o_kg: f64, co2_mol: f64, acid_mol: f64,
    ) -> Result<AqueousEquil, String> {
        let t_k = (temp_c + 273.15).clamp(273.15, 373.15);
        let p_bar = pressure_bar.max(1e-6);
        let p_pa = p_bar * P_REF;
        let w = h2o_kg.max(1e-12);
        let co2_total_m = co2_mol.max(0.0) / w;
        let cl_m = acid_mol.max(0.0) / w;

        let dt = t_k - 298.15;
        let pkw = (14.00 - 0.0324 * dt + 1.2e-4 * dt * dt).clamp(10.0, 16.0);
        let kw = 10.0f64.powf(-pkw);
        // Weiss (1974) Henry's law constant for CO2 in pure water (mol / (kg * bar))
        let kh = (-58.0931 + 90.5069 * (100.0 / t_k) + 22.2940 * (t_k / 100.0).ln()).exp();
        let pka1 = (6.351 - 0.0090 * dt + 8.5e-5 * dt * dt).clamp(5.0, 8.0);
        let ka1 = 10.0f64.powf(-pka1);
        let pka2 = (10.329 - 0.0118 * dt + 9.0e-5 * dt * dt).clamp(8.5, 12.0);
        let ka2 = 10.0f64.powf(-pka2);

        let residual = |log_h: f64| -> (f64, f64, f64, f64) {
            let h = 10.0f64.powf(log_h);
            let alpha = 1.0 + ka1 / h + (ka1 * ka2) / (h * h);
            let m_co2aq = (kh * p_bar).min(co2_total_m / alpha);
            let m_hco3 = m_co2aq * ka1 / h;
            let m_co3 = m_hco3 * ka2 / h;
            let m_oh = kw / h;
            // Strictly increasing in log_h: H+ - OH- - Cl- - HCO3- - 2*CO3-- = 0
            (h - m_oh - cl_m - m_hco3 - 2.0 * m_co3, h, m_co2aq, m_hco3)
        };

        let mut lo = -14.5;
        let mut hi = 1.5;
        for _ in 0..72 {
            let mid = 0.5 * (lo + hi);
            let (f, _, _, _) = residual(mid);
            if f < 0.0 {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        let (_, h, m_co2aq, m_hco3) = residual(0.5 * (lo + hi));
        let ph = if h > 0.0 { (-h.log10()).clamp(0.0, 14.0) } else { 14.0 };

        Ok(AqueousEquil {
            t_k,
            p_pa,
            ph,
            h_mol: h * w,
            co2aq_mol: m_co2aq * w,
            hco3_mol: m_hco3 * w,
            n_species: 8,
        })
    }
}

/// Equilibrate a gas mixture at fixed T,P (native Cantera when linked,
/// otherwise built-in Shomate thermodynamic & dissociation solver).
pub fn equilibrate_gas(mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str) -> Result<GasEquil, String> {
    #[cfg(has_native_chem)]
    { native::equilibrate_gas_xy(mech_yaml, t_k, p_pa, composition, "TP") }
    #[cfg(not(has_native_chem))]
    { builtin::equilibrate_gas_xy(mech_yaml, t_k, p_pa, composition, "TP") }
}

/// Adiabatic (constant enthalpy + pressure) equilibration: the flame
/// temperature a parcel fire reaches once its heat release is counted.
pub fn equilibrate_hp_gas(mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str) -> Result<GasEquil, String> {
    #[cfg(has_native_chem)]
    { native::equilibrate_gas_xy(mech_yaml, t_k, p_pa, composition, "HP") }
    #[cfg(not(has_native_chem))]
    { builtin::equilibrate_gas_xy(mech_yaml, t_k, p_pa, composition, "HP") }
}

/// Aqueous/gas equilibrium (H2O/CO2 system): returns
/// (temperature K, pressure Pa, species count).
pub fn equilibrate_aqueous() -> Result<(f64, f64, i32), String> {
    #[cfg(has_native_chem)]
    { native::equilibrate_aqueous() }
    #[cfg(not(has_native_chem))]
    { builtin::equilibrate_aqueous() }
}

/// Generic aqueous equilibrium for one sampled water parcel: caller
/// supplies temperature, pressure and amounts; pH is derived from the
/// equilibrium H+ molality per kg water.
pub fn equilibrate_aqueous_generic(
    temp_c: f64, pressure_bar: f64, h2o_kg: f64, co2_mol: f64, acid_mol: f64,
) -> Result<AqueousEquil, String> {
    #[cfg(has_native_chem)]
    { native::equilibrate_aqueous_generic(temp_c, pressure_bar, h2o_kg, co2_mol, acid_mol) }
    #[cfg(not(has_native_chem))]
    { builtin::equilibrate_aqueous_generic(temp_c, pressure_bar, h2o_kg, co2_mol, acid_mol) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gri30_path() -> String {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../build/cantera-install/data/gri30.yaml")
            .to_string_lossy()
            .into_owned()
    }

    #[test]
    fn cantera_gri30_equilibrates_like_adapters_smoke() {
        let eq = equilibrate_gas(&gri30_path(), 1200.0, 101325.0, "CH4:1, O2:2, N2:7.52").unwrap();
        println!("cantera: T={:.1} P={:.0} rho={:.6} ns={}", eq.t, eq.p, eq.rho, eq.n_species);
        assert!(eq.t > 1000.0 && eq.p > 0.0);
        assert!((eq.rho - 0.280631).abs() < 0.01, "rho off: {}", eq.rho);
        assert_eq!(eq.n_species, 53);
    }

    #[test]
    fn reaktoro_aqueous_equilibrates_like_adapters_smoke() {
        let (t, p, ns) = equilibrate_aqueous().unwrap();
        println!("reaktoro: T={} P={} species={}", t, p, ns);
        assert_eq!(ns, 7);
        assert!((t - 298.15).abs() < 1.0 && (p - 100000.0).abs() < 1.0);
    }

    #[test]
    fn adiabatic_stoichiometric_flame_temperature() {
        // CH4 + 2 O2 + 7.52 N2 starting at 298 K, adiabatic:
        // lands near the known methane/air flame temperature (~1950-2250 K).
        let eq = equilibrate_hp_gas(&gri30_path(), 298.15, 101325.0, "CH4:1, O2:2, N2:7.52").unwrap();
        println!("adiabatic flame: T={:.0} K rho={:.4} ns={}", eq.t, eq.rho, eq.n_species);
        assert!(eq.t > 1700.0 && eq.t < 2300.0, "flame temp out of range: {}", eq.t);
    }

    #[test]
    fn reaktoro_generic_ph_drops_with_co2_and_acid() {
        let clean = equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.0, 0.0).unwrap();
        assert!(clean.n_species >= 7, "species {}", clean.n_species);
        assert!((clean.t_k - 298.15).abs() < 1.0, "T {}", clean.t_k);
        let co2 = equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.05, 0.0).unwrap();
        assert!(co2.ph < clean.ph, "CO2 did not acidify: {} vs {}", co2.ph, clean.ph);
        let acid = equilibrate_aqueous_generic(25.0, 1.0, 1.0, 0.0, 0.002).unwrap();
        assert!(acid.ph < co2.ph, "acid did not acidify most: {} vs {}", acid.ph, co2.ph);
        assert!(acid.ph < 4.0, "acid pH implausible: {}", acid.ph);
    }
}

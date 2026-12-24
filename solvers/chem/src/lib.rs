//! Chemistry engines as a library (Phase 5 core): Cantera gas kinetics via
//! its C API (Rust FFI) and Reaktoro aqueous/mineral equilibrium via the
//! proven C++ shim. Core simulation calls these per chunk or per region
//! at coarse cadence; the engines themselves are unchanged.

use std::ffi::{c_char, c_double, c_int, CString};
use std::sync::Mutex;

/// Cantera/Reaktoro C++ backends keep global state and are not safe to call
/// concurrently (parallel test threads produced wrong flame temperatures).
/// Serialize engine calls; chemistry runs at coarse cadence by design.
static ENGINE_LOCK: Mutex<()> = Mutex::new(());

fn engine_lock() -> std::sync::MutexGuard<'static, ()> {
    ENGINE_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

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

#[derive(Clone, Debug)]
pub struct GasEquil {
    pub t: f64,
    pub p: f64,
    pub rho: f64,
    pub n_species: i32,
}

/// Equilibrate a gas mixture at fixed T,P with Cantera (mechanism file,
/// e.g. gri30.yaml). Returns equilibrium T, P, density and species count.
/// Note: solution handles are not freed (same pattern as adapters smoke);
/// callers doing millions of calls should batch per region instead.
pub fn equilibrate_gas(mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str) -> Result<GasEquil, String> {
    equilibrate_gas_xy(mech_yaml, t_k, p_pa, composition, "TP")
}

/// Adiabatic (constant enthalpy + pressure) equilibration: the flame
/// temperature a parcel fire reaches once its heat release is counted.
pub fn equilibrate_hp_gas(mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str) -> Result<GasEquil, String> {
    equilibrate_gas_xy(mech_yaml, t_k, p_pa, composition, "HP")
}

fn equilibrate_gas_xy(mech_yaml: &str, t_k: f64, p_pa: f64, composition: &str, xy: &str) -> Result<GasEquil, String> {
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

/// Reaktoro aqueous/gas equilibrium (supcrt98, H2O/CO2 system): returns
/// (temperature K, pressure Pa, species count).
pub fn equilibrate_aqueous() -> Result<(f64, f64, i32), String> {
    let _guard = engine_lock();
    let (mut t, mut p, mut ns) = (0.0f64, 0.0f64, 0i32);
    let rc = unsafe { waken_reaktoro_equilibrate(&mut t, &mut p, &mut ns) };
    if rc != 0 { return Err(format!("reaktoro equilibrate failed: {}", rc)); }
    Ok((t, p, ns))
}

/// Generic aqueous equilibrium for one sampled water parcel: caller
/// supplies temperature, pressure and amounts; pH is derived from the
/// equilibrium H+ amount per kg water. This is the per-chunk input
/// path (core chemistry-lite runs everywhere; this sampled exact
/// equilibrium calibrates/drives wet cells).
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

pub fn equilibrate_aqueous_generic(
    temp_c: f64, pressure_bar: f64, h2o_kg: f64, co2_mol: f64, acid_mol: f64,
) -> Result<AqueousEquil, String> {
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
    Ok(AqueousEquil { t_k: t, p_pa: pp, ph, h_mol: h, co2aq_mol: co2aq, hco3_mol: hco3, n_species: ns })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gri30_path() -> String {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../build/cantera-install/data/gri30.yaml")
            .to_string_lossy().into_owned()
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
        // CH4 + 2 O2 + 7.52 N2 starting at 298 K, adiabatic: Cantera
        // (gri30, HP equilibrium) should land near the known methane/air
        // flame temperature (~1950-2220 K depending on dissociation).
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

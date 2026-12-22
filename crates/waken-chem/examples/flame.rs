use waken_chem::{equilibrate_gas, equilibrate_hp_gas};
fn main() {
    let mech = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../build/cantera-install/data/gri30.yaml").to_string_lossy().into_owned();
    for (label, comp) in [
        ("air stoich", "CH4:1, O2:2, N2:7.52"),
        ("oxy-fuel", "CH4:1, O2:2"),
        ("very lean air", "CH4:1, O2:6, N2:22.56"),
    ] {
        match equilibrate_hp_gas(&mech, 298.15, 101325.0, comp) {
            Ok(eq) => println!("{}: HP T={:.0} K rho={:.4} ns={}", label, eq.t, eq.rho, eq.n_species),
            Err(e) => println!("{}: ERROR {}", label, e),
        }
        match equilibrate_gas(&mech, 2200.0, 101325.0, comp) {
            Ok(eq) => println!("{}: TP@2200 rho={:.4} ns={}", label, eq.rho, eq.n_species),
            Err(e) => println!("{}: TP ERROR {}", label, e),
        }
    }
}

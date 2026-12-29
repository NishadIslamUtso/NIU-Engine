use std::env;
use std::path::PathBuf;

fn main() {
    println!("cargo::rustc-check-cfg=cfg(has_native_chem)");

    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let root = manifest
        .parent()
        .expect("crates dir")
        .parent()
        .expect("engine root")
        .to_path_buf();
    let cantera_lib = root.join("build").join("cantera-install").join("lib");
    let reaktoro_env = root.join("tools").join("conda-envs").join("reaktoro-build");
    let reaktoro_inc = reaktoro_env.join("Library").join("include");
    let reaktoro_lib = reaktoro_env.join("Library").join("lib");
    let shim = manifest.join("reaktoro_shim.cpp");

    println!("cargo:rerun-if-changed={}", shim.display());

    // When native C++ Cantera and Reaktoro toolchains are installed locally,
    // compile and link the C++ FFI shim. Otherwise, build the built-in
    // pure-Rust thermodynamic & aqueous equilibrium backend cleanly.
    if cantera_lib.exists() && reaktoro_inc.exists() && reaktoro_lib.exists() {
        let local_eigen34 = root.join("tools").join("eigen-3.4.0");
        let reaktoro_eigen = if local_eigen34.exists() {
            local_eigen34
        } else {
            reaktoro_inc.join("eigen3")
        };
        let target = env::var("TARGET").unwrap_or_default();
        let is_msvc = target.contains("msvc");

        let mut build = cc::Build::new();
        build
            .cpp(true)
            .file(&shim)
            .include(&reaktoro_inc)
            .include(&reaktoro_eigen);

        if is_msvc {
            build.flag("/std:c++17").flag("/EHsc");
        } else {
            build.flag("-std=c++17").flag("-fexceptions");
        }

        build.compile("waken_reaktoro_shim");

        println!("cargo:rustc-link-search=native={}", cantera_lib.display());
        println!("cargo:rustc-link-lib=dylib=cantera_shared");
        println!("cargo:rustc-link-search=native={}", reaktoro_lib.display());
        if is_msvc {
            println!("cargo:rustc-link-lib=Reaktoro");
        } else {
            println!("cargo:rustc-link-lib=dylib=Reaktoro");
        }
        println!("cargo:rustc-link-lib=ws2_32");
        println!("cargo:rustc-link-lib=dbghelp");
        println!("cargo:rustc-cfg=has_native_chem");
    }
}

use std::env;
use std::path::PathBuf;

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let root = manifest.parent().expect("crates dir").parent().expect("engine root").to_path_buf();
    let chrono_src = root.join("vendor").join("chrono").join("src");
    let chrono_build = root.join("build").join("chrono-ninja");
    let chrono_lib = chrono_build.join("lib");
    let eigen_inc = root.join("tools").join("eigen-3.4.0");
    let yaml_inc = chrono_src.join("chrono_thirdparty").join("yaml-cpp").join("include");
    let bullet_inc = chrono_src.join("chrono").join("collision").join("bullet");
    let shim = manifest.join("chrono_session.cpp");

    let target = env::var("TARGET").unwrap_or_default();
    let is_msvc = target.contains("msvc");

    let mut build = cc::Build::new();
    build.cpp(true)
        .file(&shim)
        .include(&chrono_src)
        .include(&chrono_build)
        .include(&eigen_inc)
        .include(&yaml_inc)
        .include(&bullet_inc);

    if is_msvc {
        build.flag("/std:c++17")
             .flag("/EHsc");
    } else {
        build.flag("-std=c++17")
             .flag("-fexceptions");
    }

    build.compile("waken_chrono_session");

    println!("cargo:rustc-link-search=native={}", chrono_lib.display());
    println!("cargo:rustc-link-lib=dylib=Chrono_core");
    println!("cargo:rustc-link-lib=dylib=yaml-cpp");
    println!("cargo:rerun-if-changed={}", shim.display());
}

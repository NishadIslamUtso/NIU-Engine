use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let root = manifest.parent().expect("crates dir").parent().expect("engine root").to_path_buf();
    let chrono_src = root.join("vendor").join("chrono").join("src");
    let chrono_unified = root.join("build").join("chrono-ninja");
    let chrono_build = if chrono_unified.join("lib").join("Chrono_dem.lib").exists() {
        chrono_unified
    } else {
        root.join("build").join("chrono-dem")
    };
    let chrono_lib = chrono_build.join("lib");
    let eigen_inc = root.join("tools").join("eigen-3.4.0");
    let yaml_inc = chrono_src.join("chrono_thirdparty").join("yaml-cpp").join("include");
    let bullet_inc = chrono_src.join("chrono").join("collision").join("bullet");
    let cuda_root = root.join("tools").join("cuda-root");
    let shim = manifest.join("dem_session.cpp");
    let cu_src = manifest.join("dem_cuda_kernel.cu");
    let cu_hdr = manifest.join("dem_cuda_kernel.h");
    let cu_obj = out_dir.join("dem_cuda_kernel.obj");

    let target = env::var("TARGET").unwrap_or_default();
    let is_msvc = target.contains("msvc");

    // Compile explicit-cudaMalloc CUDA sm_86 Hertz-Mindlin granular DEM kernel.
    let nvcc_candidates = [
        cuda_root.join("Library").join("bin").join("nvcc.exe"),
        cuda_root.join("bin").join("nvcc.exe"),
        PathBuf::from("nvcc"),
    ];
    let nvcc = nvcc_candidates
        .iter()
        .find(|p| p.as_os_str() == "nvcc" || p.exists())
        .cloned()
        .expect("nvcc not found");

    let compiler = cc::Build::new().get_compiler();
    let mut nvcc_cmd = Command::new(&nvcc);
    nvcc_cmd
        .arg("-c")
        .arg(&cu_src)
        .arg("-o")
        .arg(&cu_obj)
        .arg("-arch=sm_86")
        .arg("-std=c++17")
        .arg("-O3")
        .arg(format!("-I{}", cuda_root.join("include").display()))
        .arg(format!("-I{}", cuda_root.join("Library").join("include").display()))
        .arg(format!("-I{}", manifest.display()));

    if is_msvc {
        if let Some(cl_dir) = compiler.path().parent() {
            nvcc_cmd.arg("-ccbin").arg(cl_dir);
        }
        nvcc_cmd.arg("--compiler-options").arg("/MD /EHsc");
        nvcc_cmd.arg("-allow-unsupported-compiler");
    } else {
        nvcc_cmd.arg("-Xcompiler").arg("-fPIC");
    }

    let status = nvcc_cmd
        .status()
        .unwrap_or_else(|e| panic!("failed to invoke nvcc ({}): {}", nvcc.display(), e));
    assert!(status.success(), "nvcc failed compiling {}", cu_src.display());

    let mut build = cc::Build::new();
    build.cpp(true)
        .file(&shim)
        .object(&cu_obj)
        .include(&manifest)
        .include(&chrono_src)
        .include(&chrono_build)
        .include(&eigen_inc)
        .include(&yaml_inc)
        .include(&bullet_inc)
        .include(cuda_root.join("include"));

    if is_msvc {
        build.flag("/std:c++17")
             .flag("/EHsc");
    } else {
        build.flag("-std=c++17")
             .flag("-fexceptions");
    }

    build.compile("waken_dem_session");

    println!("cargo:rustc-link-search=native={}", chrono_lib.display());
    println!("cargo:rustc-link-lib=dylib=Chrono_dem");
    println!("cargo:rustc-link-lib=dylib=Chrono_core");
    println!("cargo:rustc-link-lib=dylib=yaml-cpp");
    println!("cargo:rustc-link-search=native={}", cuda_root.join("lib").join("x64").display());
    println!("cargo:rustc-link-lib=dylib=cudart");
    println!("cargo:rerun-if-changed={}", shim.display());
    println!("cargo:rerun-if-changed={}", cu_src.display());
    println!("cargo:rerun-if-changed={}", cu_hdr.display());
}

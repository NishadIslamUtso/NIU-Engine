//! Example native plugin for NIU Engine.
//!
//! C ABI: `int32_t niu_expand(const char* name, const char* args,
//! char* out, int32_t cap)` — writes the expansion into `out`
//! (always NUL-terminated when cap allows), returns its length
//! excluding the NUL, or -1 for unknown commands.
//!
//! Commands:
//!   native_flatten <gx> <gz> <r> -> flatten <gx> <gz> <r> 0.25
//!   native_raise <gx> <gz>       -> raise <gx> <gz> 0.5
//!
//! WARNING: native plugins execute with full process trust in niu-core.
//! Load only plugins you built or audited. Prefer the WASM kind for
//! anything untrusted. Build with the same toolchain family as niu-core
//! (MinGW/GNU here) so the DLL loads cleanly.

use std::ffi::CStr;
use std::os::raw::{c_char, c_int};

#[no_mangle]
pub extern "C" fn niu_expand(name: *const c_char, args: *const c_char, out: *mut c_char, cap: c_int) -> c_int {
    if name.is_null() || args.is_null() || out.is_null() || cap <= 0 {
        return -1;
    }
    let name = unsafe { CStr::from_ptr(name) }.to_string_lossy();
    let args = unsafe { CStr::from_ptr(args) }.to_string_lossy();
    let expanded = match name.as_ref() {
        "native_flatten" => format!("flatten {} 0.25", args),
        "native_raise" => format!("raise {} 0.5", args),
        _ => return -1,
    };
    let bytes = expanded.as_bytes();
    let n = bytes.len().min((cap - 1) as usize);
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out as *mut u8, n);
        *out.add(n) = 0;
    }
    bytes.len() as c_int
}

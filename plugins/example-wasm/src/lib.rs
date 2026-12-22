//! Example WASM plugin for NIU Engine.
//!
//! ABI (host = niu-core, wasmi): the host writes
//! `{"command":<name>,"args":<rest>}` JSON at linear-memory offset 1024 and
//! calls `niu_expand(ptr, len) -> i64` where the return packs
//! `(out_ptr << 32) | out_len`. This module writes `{"expand":"..."}`
//! JSON into a static buffer and returns its location.
//!
//! Commands:
//!   wasm_raise <gx> <gz>       -> raise <gx> <gz> 0.5
//!   wasm_flatten <gx> <gz> <r> -> flatten <gx> <gz> <r> 0.25
//!
//! The host linker defines no imports: this module can only compute.

static mut OUT: [u8; 8192] = [0; 8192];

/// Minimal JSON string-field extraction for the host's fixed-shape input
/// (example-grade parser: no escape handling in values).
fn extract<'a>(json: &'a str, key: &str) -> Option<&'a str> {
    let pat = format!("\"{}\"", key);
    let start = json.find(&pat)? + pat.len();
    let rest = &json[start..];
    let q1 = rest.find('"')? + 1;
    let rest = &rest[q1..];
    let q2 = rest.find('"')?;
    Some(&rest[..q2])
}

#[no_mangle]
pub extern "C" fn niu_expand(ptr: i32, len: i32) -> i64 {
    if ptr < 0 || len < 0 {
        return -1;
    }
    let input = unsafe { std::slice::from_raw_parts(ptr as *const u8, len as usize) };
    let text = match std::str::from_utf8(input) {
        Ok(t) => t,
        Err(_) => return -1,
    };
    let cmd = extract(text, "command").unwrap_or("");
    let args = extract(text, "args").unwrap_or("");
    let expanded = match cmd {
        "wasm_raise" => format!("raise {} 0.5", args),
        "wasm_flatten" => format!("flatten {} 0.25", args),
        _ => return -1,
    };
    let out_json = format!("{{\"expand\":\"{}\"}}", expanded);
    let bytes = out_json.as_bytes();
    let out_ptr = unsafe { OUT.as_ptr() as i32 };
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), OUT.as_mut_ptr(), bytes.len());
    }
    ((out_ptr as i64) << 32) | (bytes.len() as i64)
}

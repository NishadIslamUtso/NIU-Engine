//! waken-native: standalone native windowed shell for Waken World.
//! Pure Rust + raw Win32/OpenGL 1.1 FFI — no external crates, no bridge,
//! no Godot. The simulation (waken-core) runs in-process; this binary
//! only renders resolver-committed state (low-poly faceted terrain,
//! parcels, agents, organisms, grain points) and sends ticks/keys back.
//!
//! Controls: drag (either button) orbit, wheel zoom, WASD/arrows pan,
//! Space play/pause, T tick +10, G toggle grains, R reset view, Esc quit.
//! `--autotest [scenario.json]` loads, ticks 30, renders one frame to
//! exports/logs/native_view.bmp and exits (CI/human verification).

use std::ffi::c_void;
use std::mem;
use std::path::{Path, PathBuf};
use std::time::Instant;

use waken_core::World;

// ---------------- Win32 / GL FFI ----------------
type HWND = *mut c_void;
type HDC = *mut c_void;
type HGLRC = *mut c_void;
type HINSTANCE = *mut c_void;

#[repr(C)]
struct POINT {
    x: i32,
    y: i32,
}
#[repr(C)]
struct RECT {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[repr(C)]
struct MSG {
    hwnd: HWND,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt: POINT,
}
#[repr(C)]
struct WNDCLASSW {
    style: u32,
    wnd_proc: Option<unsafe extern "system" fn(HWND, u32, usize, isize) -> isize>,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: HINSTANCE,
    h_icon: *mut c_void,
    h_cursor: *mut c_void,
    hbr_background: *mut c_void,
    menu_name: *const u16,
    class_name: *const u16,
}
#[repr(C)]
struct PFD {
    size: u16,
    version: u16,
    flags: u32,
    pixel_type: u8,
    color_bits: u8,
    red_bits: u8,
    red_shift: u8,
    green_bits: u8,
    green_shift: u8,
    blue_bits: u8,
    blue_shift: u8,
    alpha_bits: u8,
    alpha_shift: u8,
    accum_red: u8,
    accum_green: u8,
    accum_blue: u8,
    accum_alpha: u8,
    depth_bits: u8,
    stencil_bits: u8,
    aux_buffers: u8,
    layer_type: u8,
    reserved: u8,
    layer_mask: u32,
    visible_mask: u32,
    damage_mask: u32,
}

const WM_DESTROY: u32 = 2;
const WM_KEYDOWN: u32 = 0x0100;
const WM_MOUSEMOVE: u32 = 0x0200;
const WM_MOUSEWHEEL: u32 = 0x020A;
const PM_REMOVE: u32 = 1;
const WS_OVERLAPPEDWINDOW: u32 = 0x00CF0000;
const SW_SHOW: i32 = 5;
const VK_ESCAPE: i32 = 0x1B;
const VK_SPACE: i32 = 0x20;
const VK_LEFT: i32 = 0x25;
const VK_UP: i32 = 0x26;
const VK_RIGHT: i32 = 0x27;
const VK_DOWN: i32 = 0x28;
const VK_W: i32 = 0x57;
const VK_A: i32 = 0x41;
const VK_S: i32 = 0x53;
const VK_D: i32 = 0x44;
const VK_R: i32 = 0x52;
const VK_G: i32 = 0x47;
const VK_T: i32 = 0x54;

#[link(name = "user32")]
extern "system" {
    fn RegisterClassW(wc: *const WNDCLASSW) -> u16;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        parent: HWND,
        menu: *mut c_void,
        instance: HINSTANCE,
        param: *const c_void,
    ) -> HWND;
    fn DefWindowProcW(hwnd: HWND, msg: u32, w: usize, l: isize) -> isize;
    fn ShowWindow(hwnd: HWND, cmd: i32) -> i32;
    fn UpdateWindow(hwnd: HWND) -> i32;
    fn DestroyWindow(hwnd: HWND) -> i32;
    fn PostQuitMessage(code: i32);
    fn PeekMessageW(msg: *mut MSG, hwnd: HWND, min: u32, max: u32, remove: u32) -> i32;
    fn TranslateMessage(msg: *const MSG) -> i32;
    fn DispatchMessageW(msg: *const MSG) -> isize;
    fn GetDC(hwnd: HWND) -> HDC;
    fn ReleaseDC(hwnd: HWND, dc: HDC) -> i32;
    fn GetClientRect(hwnd: HWND, rect: *mut RECT) -> i32;
    fn GetAsyncKeyState(vkey: i32) -> i16;
    fn GetModuleHandleW(name: *const u16) -> HINSTANCE;
}
#[link(name = "gdi32")]
extern "system" {
    fn ChoosePixelFormat(dc: HDC, pfd: *const PFD) -> i32;
    fn SetPixelFormat(dc: HDC, fmt: i32, pfd: *const PFD) -> i32;
    fn SwapBuffers(dc: HDC) -> i32;
}
#[link(name = "opengl32")]
extern "system" {
    fn wglCreateContext(dc: HDC) -> HGLRC;
    fn wglMakeCurrent(dc: HDC, rc: HGLRC) -> i32;
    fn wglDeleteContext(rc: HGLRC) -> i32;
    fn glViewport(x: i32, y: i32, w: i32, h: i32);
    fn glClearColor(r: f32, g: f32, b: f32, a: f32);
    fn glClear(mask: u32);
    fn glMatrixMode(m: u32);
    fn glLoadIdentity();
    fn glFrustum(l: f64, r: f64, b: f64, t: f64, n: f64, f: f64);
    fn glLoadMatrixf(m: *const f32);
    fn glEnable(cap: u32);
    fn glDisable(cap: u32);
    fn glBegin(mode: u32);
    fn glEnd();
    fn glVertex3f(x: f32, y: f32, z: f32);
    fn glColor3f(r: f32, g: f32, b: f32);
    fn glColor4f(r: f32, g: f32, b: f32, a: f32);
    fn glPointSize(s: f32);
    fn glPixelStorei(pname: u32, param: i32);
    fn glReadPixels(x: i32, y: i32, w: i32, h: i32, fmt: u32, ty: u32, pixels: *mut c_void);
    fn glFlush();
}
const GL_COLOR_BUFFER_BIT: u32 = 0x4000;
const GL_DEPTH_BUFFER_BIT: u32 = 0x0100;
const GL_POINTS: u32 = 0x0000;
const GL_TRIANGLES: u32 = 0x0004;
const GL_PROJECTION: u32 = 0x1701;
const GL_MODELVIEW: u32 = 0x1700;
const GL_DEPTH_TEST: u32 = 0x0B71;
const GL_BLEND: u32 = 0x0BD0;
const GL_SRC_ALPHA: u32 = 0x0302;
const GL_ONE_MINUS_SRC_ALPHA: u32 = 0x0303;
const GL_PACK_ALIGNMENT: u32 = 0x0D05;
const GL_RGB: u32 = 0x1907;
const GL_UNSIGNED_BYTE: u32 = 0x1401;

// ---------------- App state ----------------
struct App {
    world: World,
    w: i32,
    h: i32,
    heights: Vec<f32>,
    waters: Vec<f32>,
    mats: Vec<u8>,
    dets: Vec<f32>,
    yaw: f64,
    pitch: f64,
    dist: f64,
    target: [f64; 3],
    playing: bool,
    show_grains: bool,
    prev_mouse: (i32, i32),
    dragging: bool,
}

static mut APP: Option<App> = None;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn refresh_cells(app: &mut App) {
    let cells = app.world.cells();
    let mut w = 0;
    let mut h = 0;
    for (_, c) in &cells {
        w = w.max(c.gx + 1);
        h = h.max(c.gz + 1);
    }
    app.w = w;
    app.h = h;
    let n = (w.max(0) * h.max(0)) as usize;
    app.heights = vec![0.0; n];
    app.waters = vec![0.0; n];
    app.mats = vec![0; n];
    app.dets = vec![0.0; n];
    for (_, c) in &cells {
        if c.gx < 0 || c.gz < 0 || c.gx >= w || c.gz >= h {
            continue;
        }
        let i = (c.gz * w + c.gx) as usize;
        app.heights[i] = c.ground_h as f32;
        app.waters[i] = c.water as f32;
        app.mats[i] = c.material;
        app.dets[i] = c.detritus as f32;
    }
}

const MAT_COLORS: [[f32; 3]; 5] = [
    [0.45, 0.36, 0.22],
    [0.62, 0.48, 0.34],
    [0.82, 0.72, 0.50],
    [0.50, 0.50, 0.53],
    [0.72, 0.64, 0.50],
];

fn cell_color(mat: u8, water: f32, det: f32) -> [f32; 3] {
    let mut c = MAT_COLORS[(mat as usize).min(4)];
    if water > 0.03 {
        c = lerp3(c, [0.55, 0.50, 0.38], 0.6);
    } else if det > 0.02 {
        c = lerp3(c, [0.35, 0.52, 0.26], (0.25 + det).clamp(0.0, 0.75));
    }
    c
}
fn lerp3(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

fn tri(a: [f64; 3], b: [f64; 3], c: [f64; 3], col: [f32; 3]) {
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ];
    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-9);
    let sun = [0.45f64, 0.8, 0.35];
    let sl = (sun[0] * sun[0] + sun[1] * sun[1] + sun[2] * sun[2]).sqrt();
    let dot = ((n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]) / (len * sl)).abs();
    let shade = (0.45 + 0.55 * dot) as f32;
    unsafe {
        glColor3f(col[0] * shade, col[1] * shade, col[2] * shade);
        glVertex3f(a[0] as f32, a[1] as f32, a[2] as f32);
        glVertex3f(b[0] as f32, b[1] as f32, b[2] as f32);
        glVertex3f(c[0] as f32, c[1] as f32, c[2] as f32);
    }
}

fn quad(a: [f64; 3], b: [f64; 3], c: [f64; 3], d: [f64; 3], col: [f32; 3]) {
    tri(a, b, c, col);
    tri(a, c, d, col);
}

fn rot_y(p: [f64; 3], yaw: f64) -> [f64; 3] {
    let (s, c) = yaw.sin_cos();
    [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
}

fn add3(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn draw_box(center: [f64; 3], size: [f64; 3], yaw: f64, col: [f32; 3]) {
    let (x, y, z) = (size[0] / 2.0, size[1] / 2.0, size[2] / 2.0);
    let v: Vec<[f64; 3]> = [
        [-x, -y, -z],
        [x, -y, -z],
        [x, -y, z],
        [-x, -y, z],
        [-x, y, -z],
        [x, y, -z],
        [x, y, z],
        [-x, y, z],
    ]
    .iter()
    .map(|p| add3(center, rot_y(*p, yaw)))
    .collect();
    unsafe { glBegin(GL_TRIANGLES) };
    quad(v[4], v[5], v[6], v[7], col); // top
    quad(v[3], v[2], v[1], v[0], col); // bottom
    quad(v[0], v[1], v[5], v[4], col); // -z
    quad(v[2], v[3], v[7], v[6], col); // +z
    quad(v[1], v[2], v[6], v[5], col); // +x
    quad(v[3], v[0], v[4], v[7], col); // -x
    unsafe { glEnd() };
}

fn draw_prism(center: [f64; 3], size: [f64; 3], yaw: f64, col: [f32; 3]) {
    // triangular prism: ridge along local X
    let (x, y, z) = (size[0] / 2.0, size[1] / 2.0, size[2] / 2.0);
    let ts = |p: [f64; 3]| add3(center, rot_y(p, yaw));
    let a = ts([-x, -y, -z]);
    let b = ts([x, -y, -z]);
    let c = ts([x, -y, z]);
    let d = ts([-x, -y, z]);
    let e = ts([-x, y, 0.0]);
    let f = ts([x, y, 0.0]);
    unsafe { glBegin(GL_TRIANGLES) };
    quad(a, b, f, e, col); // back slope
    quad(c, d, e, f, col); // front slope
    tri(d, c, a, col);
    tri(b, f, e, col);
    // gables
    tri(a, e, d, col);
    tri(b, c, f, col);
    unsafe { glEnd() };
}

fn draw_cone(center: [f64; 3], radius: f64, height: f64, col: [f32; 3]) {
    let apex = [center[0], center[1] + height, center[2]];
    let base_y = center[1];
    let seg = 7;
    unsafe { glBegin(GL_TRIANGLES) };
    for i in 0..seg {
        let a0 = (i as f64 / seg as f64) * std::f64::consts::TAU;
        let a1 = ((i + 1) as f64 / seg as f64) * std::f64::consts::TAU;
        let p0 = [center[0] + a0.cos() * radius, base_y, center[2] + a0.sin() * radius];
        let p1 = [center[0] + a1.cos() * radius, base_y, center[2] + a1.sin() * radius];
        tri(p0, p1, apex, col);
    }
    unsafe { glEnd() };
}

const JOB_COLORS: [[f32; 3]; 8] = [
    [0.9, 0.5, 0.15],
    [0.3, 0.65, 0.3],
    [0.25, 0.45, 0.85],
    [0.65, 0.35, 0.75],
    [0.2, 0.7, 0.7],
    [0.6, 0.45, 0.3],
    [0.95, 0.55, 0.65],
    [0.55, 0.55, 0.6],
];

fn render(app: &App, width: i32, height: i32) {
    unsafe {
        glViewport(0, 0, width.max(1), height.max(1));
        glClearColor(0.55, 0.72, 0.9, 1.0);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        glMatrixMode(GL_PROJECTION);
        glLoadIdentity();
        let aspect = (width.max(1) as f64) / (height.max(1) as f64);
        let t = 0.05206f64; // tan(27.5deg)*near(0.1)
        glFrustum(-t * aspect, t * aspect, -t, t, 0.1, 600.0);
        glMatrixMode(GL_MODELVIEW);
        // spherical camera
        let (sy, cy) = app.yaw.sin_cos();
        let (sp, cp) = app.pitch.sin_cos();
        let eye = [
            app.target[0] + app.dist * cp * sy,
            app.target[1] - app.dist * sp,
            app.target[2] + app.dist * cp * cy,
        ];
        let fwd_raw = [
            app.target[0] - eye[0],
            app.target[1] - eye[1],
            app.target[2] - eye[2],
        ];
        let fl = (fwd_raw[0] * fwd_raw[0] + fwd_raw[1] * fwd_raw[1] + fwd_raw[2] * fwd_raw[2])
            .sqrt()
            .max(1e-9);
        let fwd = [fwd_raw[0] / fl, fwd_raw[1] / fl, fwd_raw[2] / fl];
        let up0 = [0.0, 1.0, 0.0];
        let mut right = [
            fwd[1] * up0[2] - fwd[2] * up0[1],
            fwd[2] * up0[0] - fwd[0] * up0[2],
            fwd[0] * up0[1] - fwd[1] * up0[0],
        ];
        let rl = (right[0] * right[0] + right[1] * right[1] + right[2] * right[2])
            .sqrt()
            .max(1e-9);
        right = [right[0] / rl, right[1] / rl, right[2] / rl];
        let up = [
            right[1] * fwd[2] - right[2] * fwd[1],
            right[2] * fwd[0] - right[0] * fwd[2],
            right[0] * fwd[1] - right[1] * fwd[0],
        ];
        let m: [f32; 16] = [
            right[0] as f32, up[0] as f32, (-fwd[0]) as f32, 0.0,
            right[1] as f32, up[1] as f32, (-fwd[1]) as f32, 0.0,
            right[2] as f32, up[2] as f32, (-fwd[2]) as f32, 0.0,
            (-(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2])) as f32,
            (-(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2])) as f32,
            (fwd[0] * eye[0] + fwd[1] * eye[1] + fwd[2] * eye[2]) as f32,
            1.0,
        ];
        glLoadMatrixf(m.as_ptr());
        glEnable(GL_DEPTH_TEST);
        glEnable(GL_BLEND);
        // blend funcs via direct externs below (set each frame, cheap)
        gl_blend_func(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    }
    let (w, h) = (app.w, app.h);
    if w < 2 || h < 2 {
        unsafe { glFlush() };
        return;
    }
    let v3 = |gx: i32, gz: i32| -> [f64; 3] {
        [gx as f64, app.heights[(gz * w + gx) as usize] as f64, gz as f64]
    };
    unsafe { glBegin(GL_TRIANGLES) };
    for gz in 0..h - 1 {
        for gx in 0..w - 1 {
            let i00 = (gz * w + gx) as usize;
            let i11 = ((gz + 1) * w + gx + 1) as usize;
            let ca = cell_color(app.mats[i00], app.waters[i00], app.dets[i00]);
            let cb = cell_color(app.mats[i11], app.waters[i11], app.dets[i11]);
            let v00 = v3(gx, gz);
            let v10 = v3(gx + 1, gz);
            let v01 = v3(gx, gz + 1);
            let v11 = v3(gx + 1, gz + 1);
            tri(v00, v10, v11, ca);
            tri(v00, v11, v01, cb);
        }
    }
    // skirt
    let skirt_col = [0.42f32, 0.33, 0.22];
    let bot = -2.5f64;
    for gx in 0..w - 1 {
        let a = v3(gx, 0);
        let b = v3(gx + 1, 0);
        quad(a, b, [b[0], bot, b[2]], [a[0], bot, a[2]], skirt_col);
        let c = v3(gx, h - 1);
        let d = v3(gx + 1, h - 1);
        quad(d, c, [c[0], bot, c[2]], [d[0], bot, d[2]], skirt_col);
    }
    for gz in 0..h - 1 {
        let a = v3(0, gz);
        let b = v3(0, gz + 1);
        quad(b, a, [a[0], bot, a[2]], [b[0], bot, b[2]], skirt_col);
        let c = v3(w - 1, gz);
        let d = v3(w - 1, gz + 1);
        quad(c, d, [d[0], bot, d[2]], [c[0], bot, c[2]], skirt_col);
    }
    unsafe { glEnd() };
    // water
    unsafe { glBegin(GL_TRIANGLES) };
    for gz in 0..h - 1 {
        for gx in 0..w - 1 {
            let i00 = (gz * w + gx) as usize;
            let i10 = i00 + 1;
            let i01 = i00 + w as usize;
            let i11 = i01 + 1;
            if app.waters[i00] > 0.03 || app.waters[i10] > 0.03 || app.waters[i01] > 0.03 || app.waters[i11] > 0.03 {
                let wc = [0.3f32, 0.55, 0.9];
                let mk = |i: usize, gx: i32, gz: i32| -> [f64; 3] {
                    [gx as f64, app.heights[i] as f64 + app.waters[i] as f64 + 0.04, gz as f64]
                };
                let a = mk(i00, gx, gz);
                let b = mk(i10, gx + 1, gz);
                let c = mk(i01, gx, gz + 1);
                let d = mk(i11, gx + 1, gz + 1);
                unsafe { glColor4f(0.3, 0.55, 0.9, 0.75) };
                let _ = wc;
                tri(a, b, d, wc);
                tri(a, d, c, wc);
            }
        }
    }
    unsafe { glEnd() };
    // parcels
    for (_id, pos, p) in app.world.parcels() {
        let size = [p.size[0], p.size[1], p.size[2]];
        let q = app.world.rotation(_id).unwrap_or([1.0, 0.0, 0.0, 0.0]);
        let mut yaw = (2.0 * (q[0] * q[2] + q[1] * q[3])).atan2(1.0 - 2.0 * (q[2] * q[2] + q[3] * q[3]));
        let building = size[0].max(size[2]) >= 1.3 && size[1] >= 0.9;
        if building {
            if size[2] > size[0] {
                yaw += std::f64::consts::FRAC_PI_2;
            }
            let wall_c = [pos[0], pos[1] - size[1] * 0.25, pos[2]];
            draw_box(wall_c, [size[0], size[1] * 0.5, size[2]], yaw, [0.88, 0.8, 0.66]);
            let roof_c = [pos[0], pos[1] + size[1] * 0.28, pos[2]];
            draw_prism(roof_c, [size[0] * 1.14, size[1] * 0.95, size[2] * 1.14], yaw, [0.72, 0.38, 0.22]);
        } else {
            let col = if p.temp_k > 700.0 { [0.95, 0.4, 0.1] } else { [0.55, 0.42, 0.3] };
            draw_box(pos, size, yaw, col);
        }
    }
    // agents
    for (id, a) in app.world.agents() {
        if let Some(pos) = app.world.position(id) {
            let col = JOB_COLORS[(a.job as usize) % 8];
            draw_box([pos[0], pos[1] + 0.55, pos[2]], [0.36, 1.1, 0.36], 0.0, col);
            draw_box([pos[0], pos[1] + 1.18, pos[2]], [0.3, 0.3, 0.3], 0.4, [0.92, 0.72, 0.55]);
        }
    }
    // organisms: species 1 = grazer box, else tree
    for (id, o) in app.world.organisms() {
        if let Some(pos) = app.world.position(id) {
            if o.species == 1 {
                let s = (o.biomass as f64).clamp(0.4, 1.8);
                draw_box([pos[0], pos[1] + 0.3 * s, pos[2]], [0.7 * s, 0.5 * s, 0.7 * s], 0.3, [0.62, 0.48, 0.34]);
            } else {
                let s = ((o.biomass * 1.6) as f64).clamp(0.5, 2.4);
                draw_box([pos[0], pos[1] + 0.3 * s, pos[2]], [0.16 * s, 0.6 * s, 0.16 * s], 0.0, [0.42, 0.3, 0.18]);
                draw_cone([pos[0], pos[1] + 0.6 * s, pos[2]], 0.38 * s, 1.7 * s, [0.22, 0.42, 0.2]);
            }
        }
    }
    // grain points
    if app.show_grains {
        let pts = app.world.grain_particle_positions(6000);
        if !pts.is_empty() {
            unsafe {
                glPointSize(3.0);
                glBegin(GL_POINTS);
                glColor3f(0.85, 0.7, 0.35);
                for p in &pts {
                    glVertex3f(p[0] as f32, p[1] as f32, p[2] as f32);
                }
                glEnd();
            }
        }
    }
    unsafe { glFlush() };
}

#[link(name = "opengl32")]
extern "system" {
    #[link_name = "glBlendFunc"]
    fn gl_blend_func(s: u32, d: u32);
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, w: usize, l: isize) -> isize {
    let app = match APP.as_mut() {
        Some(a) => a,
        None => return DefWindowProcW(hwnd, msg, w, l),
    };
    match msg {
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        WM_MOUSEMOVE => {
            let x = (l & 0xffff) as i16 as i32;
            let y = ((l >> 16) & 0xffff) as i16 as i32;
            let buttons = w & 0x7;
            if buttons != 0 && app.dragging {
                app.yaw -= (x - app.prev_mouse.0) as f64 * 0.005;
                app.pitch = (app.pitch - (y - app.prev_mouse.1) as f64 * 0.005).clamp(-1.35, -0.12);
            }
            if buttons != 0 {
                app.dragging = true;
            } else {
                app.dragging = false;
            }
            app.prev_mouse = (x, y);
            0
        }
        WM_MOUSEWHEEL => {
            let delta = ((w >> 16) & 0xffff) as i16 as i32;
            if delta > 0 {
                app.dist = (app.dist * 0.9).max(6.0);
            } else if delta < 0 {
                app.dist = (app.dist * 1.1).min(200.0);
            }
            0
        }
        WM_KEYDOWN => {
            let key = w as i32;
            match key {
                VK_ESCAPE => {
                    DestroyWindow(hwnd);
                }
                VK_SPACE => app.playing = !app.playing,
                VK_R => reset_view(app),
                VK_G => app.show_grains = !app.show_grains,
                VK_T => {
                    for _ in 0..10 {
                        app.world.tick_all(1.0);
                    }
                    refresh_cells(app);
                }
                _ => {}
            }
            0
        }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}

fn reset_view(app: &mut App) {
    app.target = [app.w as f64 * 0.5, 0.0, app.h as f64 * 0.5];
    app.dist = 30.0;
    app.yaw = 0.7;
    app.pitch = -0.62;
}

fn find_scenario(explicit: Option<&str>) -> Option<PathBuf> {
    if let Some(p) = explicit {
        let pb = PathBuf::from(p);
        if pb.exists() {
            return Some(pb);
        }
    }
    let mut starts: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            starts.push(d.to_path_buf());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    for start in starts {
        let mut dir: Option<&Path> = Some(&start);
        while let Some(d) = dir {
            let cand = d.join("data").join("big_village.json");
            if cand.exists() {
                return Some(cand);
            }
            dir = d.parent();
        }
    }
    None
}

fn create_window(title: &str) -> (HWND, HDC, HGLRC) {
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        let class_name = wide("WakenNative");
        let wc = WNDCLASSW {
            style: 0,
            wnd_proc: Some(wnd_proc),
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: instance,
            h_icon: std::ptr::null_mut(),
            h_cursor: std::ptr::null_mut(),
            hbr_background: std::ptr::null_mut(),
            menu_name: std::ptr::null(),
            class_name: class_name.as_ptr(),
        };
        RegisterClassW(&wc);
        let t = wide(title);
        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            t.as_ptr(),
            WS_OVERLAPPEDWINDOW,
            100,
            100,
            1180,
            760,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null(),
        );
        assert!(!hwnd.is_null(), "CreateWindowExW failed");
        let dc = GetDC(hwnd);
        let pfd = PFD {
            size: mem::size_of::<PFD>() as u16,
            version: 1,
            flags: 0x1 | 0x4 | 0x20,
            pixel_type: 1,
            color_bits: 32,
            red_bits: 8,
            red_shift: 0,
            green_bits: 8,
            green_shift: 0,
            blue_bits: 8,
            blue_shift: 0,
            alpha_bits: 8,
            alpha_shift: 0,
            accum_red: 0,
            accum_green: 0,
            accum_blue: 0,
            accum_alpha: 0,
            depth_bits: 24,
            stencil_bits: 0,
            aux_buffers: 0,
            layer_type: 0,
            reserved: 0,
            layer_mask: 0,
            visible_mask: 0,
            damage_mask: 0,
        };
        let fmt = ChoosePixelFormat(dc, &pfd);
        assert!(fmt != 0, "ChoosePixelFormat failed");
        assert!(SetPixelFormat(dc, fmt, &pfd) != 0, "SetPixelFormat failed");
        let rc = wglCreateContext(dc);
        assert!(!rc.is_null(), "wglCreateContext failed");
        assert!(wglMakeCurrent(dc, rc) != 0, "wglMakeCurrent failed");
        ShowWindow(hwnd, SW_SHOW);
        UpdateWindow(hwnd);
        (hwnd, dc, rc)
    }
}

fn write_bmp(path: &Path, width: i32, height: i32, rgb: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let row_size = ((width as usize * 3 + 3) / 4) * 4;
    let img_size = row_size * height as usize;
    let mut f = std::fs::File::create(path)?;
    // BITMAPFILEHEADER (14) + BITMAPINFOHEADER (40); rows in `rgb` are
    // bottom-up GL order which matches positive-height BMP order.
    f.write_all(b"BM")?;
    f.write_all(&((54usize + img_size) as u32).to_le_bytes())?;
    f.write_all(&0u32.to_le_bytes())?;
    f.write_all(&54u32.to_le_bytes())?;
    f.write_all(&40u32.to_le_bytes())?;
    f.write_all(&width.to_le_bytes())?;
    f.write_all(&height.to_le_bytes())?;
    f.write_all(&1u16.to_le_bytes())?;
    f.write_all(&24u16.to_le_bytes())?;
    f.write_all(&0u32.to_le_bytes())?;
    f.write_all(&(img_size as u32).to_le_bytes())?;
    f.write_all(&2835i32.to_le_bytes())?;
    f.write_all(&2835i32.to_le_bytes())?;
    f.write_all(&0u32.to_le_bytes())?;
    f.write_all(&0u32.to_le_bytes())?;
    // GL_RGB rows are R,G,B top... BMP wants B,G,R per pixel.
    let src_row = width as usize * 3;
    let pad = row_size - src_row;
    for row in rgb.chunks(src_row) {
        for px in row.chunks(3) {
            f.write_all(&[px[2], px[1], px[0]])?;
        }
        for _ in 0..pad {
            f.write_all(&[0u8])?;
        }
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let autotest = args.iter().any(|a| a == "--autotest");
    let explicit = args.get(2).cloned().or_else(|| {
        if autotest {
            args.get(1).cloned().filter(|a| !a.starts_with("--"))
        } else {
            args.get(1).cloned().filter(|a| !a.starts_with("--"))
        }
    });
    let scen_path = find_scenario(explicit.as_deref()).expect("scenario not found (data/big_village.json)");
    let text = std::fs::read_to_string(&scen_path).expect("read scenario");
    let world = World::from_scenario_json(&text).expect("parse scenario");
    let mut app = App {
        world,
        w: 0,
        h: 0,
        heights: Vec::new(),
        waters: Vec::new(),
        mats: Vec::new(),
        dets: Vec::new(),
        yaw: 0.7,
        pitch: -0.62,
        dist: 30.0,
        target: [24.0, 0.0, 16.0],
        playing: false,
        show_grains: true,
        prev_mouse: (0, 0),
        dragging: false,
    };
    refresh_cells(&mut app);
    reset_view(&mut app);
    unsafe {
        APP = Some(app);
    }

    if autotest {
        {
            let a = unsafe { APP.as_mut().unwrap() };
            for _ in 0..30 {
                a.world.tick_all(1.0);
            }
            refresh_cells(a);
            let (c, ag, pa, gr) = a.world.world_counts();
            println!("tick done: cells={} agents={} parcels={} grain_piles={}", c, ag, pa, gr);
        }
        let (hwnd, dc, rc) = create_window("Waken World (native Rust) - autotest");
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        unsafe {
            GetClientRect(hwnd, &mut rect);
            let a = APP.as_ref().unwrap();
            for _ in 0..3 {
                render(a, rect.right - rect.left, rect.bottom - rect.top);
                SwapBuffers(dc);
            }
            let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
            let mut pixels = vec![0u8; (w * h * 3) as usize];
            glPixelStorei(GL_PACK_ALIGNMENT, 1);
            glReadPixels(0, 0, w, h, GL_RGB, GL_UNSIGNED_BYTE, pixels.as_mut_ptr() as *mut c_void);
            let engine_root = scen_path
                .parent()
                .and_then(|p| p.parent())
                .unwrap_or(Path::new("."))
                .to_path_buf();
            let out = engine_root.join("exports").join("logs").join("native_view.bmp");
            write_bmp(&out, w, h, &pixels).expect("write bmp");
            println!("NATIVE_AUTOTEST_OK {}", out.display());
            wglMakeCurrent(dc, std::ptr::null_mut());
            wglDeleteContext(rc);
            ReleaseDC(hwnd, dc);
            DestroyWindow(hwnd);
        }
        return;
    }

    let (hwnd, dc, _rc) = create_window("Waken World (native Rust) - drag orbit, wheel zoom, WASD pan, Space play");
    let mut msg = MSG {
        hwnd: std::ptr::null_mut(),
        message: 0,
        w_param: 0,
        l_param: 0,
        time: 0,
        pt: POINT { x: 0, y: 0 },
    };
    let start = Instant::now();
    let mut last_tick = Instant::now();
    let mut last_frame = Instant::now();
    loop {
        let mut pumped = false;
        unsafe {
            while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                pumped = true;
                if msg.message == 0x0012 {
                    // WM_QUIT
                    std::process::exit(0);
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        let _ = pumped;
        let now = Instant::now();
        let dt = (now - last_frame).as_secs_f64().min(0.1);
        last_frame = now;
        {
            let a = unsafe { APP.as_mut().unwrap() };
            // keyboard pan
            let (sy, cy) = a.yaw.sin_cos();
            let fwd = [-sy, 0.0, -cy];
            let right = [cy, 0.0, -sy];
            let speed = 18.0 * dt;
            unsafe {
                if GetAsyncKeyState(VK_W) < 0 || GetAsyncKeyState(VK_UP) < 0 {
                    a.target = add3(a.target, [fwd[0] * speed, 0.0, fwd[2] * speed]);
                }
                if GetAsyncKeyState(VK_S) < 0 || GetAsyncKeyState(VK_DOWN) < 0 {
                    a.target = add3(a.target, [-fwd[0] * speed, 0.0, -fwd[2] * speed]);
                }
                if GetAsyncKeyState(VK_D) < 0 || GetAsyncKeyState(VK_RIGHT) < 0 {
                    a.target = add3(a.target, [right[0] * speed, 0.0, right[2] * speed]);
                }
                if GetAsyncKeyState(VK_A) < 0 || GetAsyncKeyState(VK_LEFT) < 0 {
                    a.target = add3(a.target, [-right[0] * speed, 0.0, -right[2] * speed]);
                }
            }
            if a.playing && (now - last_tick).as_millis() >= 200 {
                last_tick = now;
                a.world.tick_all(1.0);
                refresh_cells(a);
            }
            let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            unsafe {
                GetClientRect(hwnd, &mut rect);
                render(a, rect.right - rect.left, rect.bottom - rect.top);
                SwapBuffers(dc);
            }
        }
        if now.duration_since(start).as_secs() > 86400 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
}

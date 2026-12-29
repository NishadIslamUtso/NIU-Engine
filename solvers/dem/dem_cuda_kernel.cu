#include "dem_cuda_kernel.h"

#include <cuda_runtime.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>

// Explicit-cudaMalloc CUDA sm_86 nonlinear Hertz-Mindlin granular DEM solver.
// ZERO cudaMallocManaged / Unified Memory calls — runs natively and reliably on
// Windows WDDM consumer GPUs (e.g. RTX 3050 Laptop) where Chrono's ChSystemDem
// fails with STATUS_IN_PAGE_ERROR (0xC0000006).
//
// Coordinates: world Y-up, gravity = (0, -9.81, 0).
// Physics:
//   - Nonlinear Hertz-Mindlin normal contact: k_n = (4/3) E* sqrt(R*), delta^(3/2)
//   - Tsuji viscoelastic normal & tangential damping from restitution coefficient e
//   - Persistent Mindlin-Deresiewicz tangential spring history per contact slot (MAX_CONTACTS=16)
//   - Coulomb static/dynamic friction cone clamp (|F_t| <= mu * F_n)
//   - Smooth rolling resistance torque (mu_r = 0.08 * r * F_n)
//   - 5 enclosing domain boundary planes (floor, -X, +X, -Z, +Z)
//   - Direct all-pairs for n <= 1024; 3D uniform spatial hash grid for n > 1024
//   - Symplectic Euler integration in IEEE-754 double precision

namespace {

static constexpr int kMaxContacts = 16;
static constexpr int kHashTableSize = 32768; // power of 2 for fast bitmasking
static constexpr double kPi = 3.14159265358979323846;
static constexpr double kSqrt5Over6 = 0.91287092917527685576; // sqrt(5/6)
static constexpr double kGravityY = -9.81;
static constexpr double kPoisson = 0.3;
static constexpr double kRollingMu = 0.08;
static constexpr double kRollingRampOmega = 0.25;

struct DemParams {
    int n;
    double radius;
    double mass;
    double inv_mass;
    double inertia;
    double inv_inertia;
    double mu;
    double beta;
    double e_star_ss;   // sphere-sphere effective Young's modulus
    double g_star_ss;   // sphere-sphere effective shear modulus
    double r_star_ss;   // sphere-sphere effective radius (r/2)
    double m_star_ss;   // sphere-sphere effective mass (m/2)
    double e_star_sw;   // sphere-wall effective Young's modulus
    double g_star_sw;   // sphere-wall effective shear modulus
    double r_star_sw;   // sphere-wall effective radius (r)
    double m_star_sw;   // sphere-wall effective mass (m)
    double floor_y;
    double min_x;
    double max_x;
    double min_z;
    double max_z;
    double cell_size;
    double dt;
};

__device__ __forceinline__ int hash_cell(int ix, int iy, int iz) {
    uint32_t h = (uint32_t)(ix * 73856093) ^ (uint32_t)(iy * 19349663) ^ (uint32_t)(iz * 83492791);
    return (int)(h & (uint32_t)(kHashTableSize - 1));
}

__global__ void dem_build_hash_kernel(
    int n,
    double cell_size,
    const double* __restrict__ px,
    const double* __restrict__ py,
    const double* __restrict__ pz,
    int* __restrict__ cell_head,
    int* __restrict__ next_particle)
{
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= n) return;
    int ix = (int)floor(px[i] / cell_size);
    int iy = (int)floor(py[i] / cell_size);
    int iz = (int)floor(pz[i] / cell_size);
    int h = hash_cell(ix, iy, iz);
    next_particle[i] = atomicExch(&cell_head[h], i);
}

__device__ __forceinline__ void resolve_tangential_slot(
    int* c_ids,
    double* c_tx,
    double* c_ty,
    double* c_tz,
    int other_id,
    double nx, double ny, double nz,
    double vtx, double vty, double vtz,
    double st, double gamma_t, double fn, double mu, double dt,
    double& out_ftx, double& out_fty, double& out_ftz)
{
    int slot = -1;
    int empty_slot = -1;
    for (int s = 0; s < kMaxContacts; ++s) {
        int cid = c_ids[s];
        if (cid == other_id) {
            slot = s;
            break;
        }
        if (cid == 0 && empty_slot < 0) {
            empty_slot = s;
        }
    }
    if (slot < 0) {
        slot = (empty_slot >= 0) ? empty_slot : (other_id & (kMaxContacts - 1));
        if (slot < 0) slot = (-other_id) & (kMaxContacts - 1);
        c_ids[slot] = other_id;
        c_tx[slot] = 0.0;
        c_ty[slot] = 0.0;
        c_tz[slot] = 0.0;
    }

    double xtx = c_tx[slot];
    double xty = c_ty[slot];
    double xtz = c_tz[slot];

    // Project previous tangential displacement onto current tangent plane.
    double dot_n = xtx * nx + xty * ny + xtz * nz;
    xtx -= dot_n * nx;
    xty -= dot_n * ny;
    xtz -= dot_n * nz;

    // Accumulate incremental tangential slip.
    xtx += vtx * dt;
    xty += vty * dt;
    xtz += vtz * dt;

    double ftx = -st * xtx - gamma_t * vtx;
    double fty = -st * xty - gamma_t * vty;
    double ftz = -st * xtz - gamma_t * vtz;

    double ft_mag = sqrt(ftx * ftx + fty * fty + ftz * ftz);
    double ft_max = mu * fn;
    if (ft_mag > ft_max && ft_mag > 1e-18) {
        double scale = ft_max / ft_mag;
        ftx *= scale;
        fty *= scale;
        ftz *= scale;
        double inv_st = 1.0 / fmax(st, 1e-9);
        xtx = -ftx * inv_st;
        xty = -fty * inv_st;
        xtz = -ftz * inv_st;
    }

    c_tx[slot] = xtx;
    c_ty[slot] = xty;
    c_tz[slot] = xtz;
    out_ftx = ftx;
    out_fty = fty;
    out_ftz = ftz;
}

__device__ __forceinline__ void apply_hertz_mindlin_contact(
    int other_id,
    bool is_wall,
    double delta,
    double nx, double ny, double nz,
    double r,
    double r_star, double m_star, double e_star, double g_star,
    double beta, double mu, double dt,
    double vix, double viy, double viz,
    double vjx, double vjy, double vjz,
    double wix, double wiy, double wiz,
    double wjx, double wjy, double wjz,
    int* c_ids, double* c_tx, double* c_ty, double* c_tz,
    double& fx, double& fy, double& fz,
    double& tx, double& ty, double& tz)
{
    double sqrt_r_delta = sqrt(fmax(r_star * delta, 0.0));
    double kn = (4.0 / 3.0) * e_star * sqrt(r_star);
    double sn = 2.0 * e_star * sqrt_r_delta;
    double gamma_n = 2.0 * kSqrt5Over6 * beta * sqrt(sn * m_star);

    double rvx = vix - vjx;
    double rvy = viy - vjy;
    double rvz = viz - vjz;
    double vn = rvx * nx + rvy * ny + rvz * nz;

    double fn = kn * delta * sqrt(delta) - gamma_n * vn;
    if (fn <= 0.0) return;

    fx += fn * nx;
    fy += fn * ny;
    fz += fn * nz;

    // Contact-point relative velocity:
    //   sphere-sphere: (vi - vj) - r * (wi + wj) x n
    //   sphere-wall:   vi - r * (wi x n)
    double wsx = is_wall ? wix : (wix + wjx);
    double wsy = is_wall ? wiy : (wiy + wjy);
    double wsz = is_wall ? wiz : (wiz + wjz);
    double cx = wsy * nz - wsz * ny;
    double cy = wsz * nx - wsx * nz;
    double cz = wsx * ny - wsy * nx;

    double vcx = rvx - r * cx;
    double vcy = rvy - r * cy;
    double vcz = rvz - r * cz;
    double vcn = vcx * nx + vcy * ny + vcz * nz;
    double vtx = vcx - vcn * nx;
    double vty = vcy - vcn * ny;
    double vtz = vcz - vcn * nz;

    double st = 8.0 * g_star * sqrt_r_delta;
    double gamma_t = 2.0 * kSqrt5Over6 * beta * sqrt(st * m_star);

    double ftx = 0.0, fty = 0.0, ftz = 0.0;
    resolve_tangential_slot(
        c_ids, c_tx, c_ty, c_tz,
        other_id, nx, ny, nz, vtx, vty, vtz,
        st, gamma_t, fn, mu, dt,
        ftx, fty, ftz);

    fx += ftx;
    fy += fty;
    fz += ftz;

    // Torque on grain i: (-r * n) x F_t
    double rx = -r * nx;
    double ry = -r * ny;
    double rz = -r * nz;
    tx += ry * ftz - rz * fty;
    ty += rz * ftx - rx * ftz;
    tz += rx * fty - ry * ftx;

    // Smooth rolling resistance torque opposing relative angular velocity.
    double wrx = is_wall ? wix : (wix - wjx);
    double wry = is_wall ? wiy : (wiy - wjy);
    double wrz = is_wall ? wiz : (wiz - wjz);
    double w_mag = sqrt(wrx * wrx + wry * wry + wrz * wrz);
    if (w_mag > 1e-12) {
        double ramp = fmin(1.0, w_mag / kRollingRampOmega);
        double tau_scale = -kRollingMu * r * fn * ramp / w_mag;
        tx += wrx * tau_scale;
        ty += wry * tau_scale;
        tz += wrz * tau_scale;
    }
}

__global__ void dem_forces_kernel(
    DemParams p,
    const double* __restrict__ px,
    const double* __restrict__ py,
    const double* __restrict__ pz,
    const double* __restrict__ vx,
    const double* __restrict__ vy,
    const double* __restrict__ vz,
    const double* __restrict__ wx,
    const double* __restrict__ wy,
    const double* __restrict__ wz,
    int* __restrict__ c_ids_all,
    double* __restrict__ c_tx_all,
    double* __restrict__ c_ty_all,
    double* __restrict__ c_tz_all,
    double* __restrict__ out_fx,
    double* __restrict__ out_fy,
    double* __restrict__ out_fz,
    double* __restrict__ out_tx,
    double* __restrict__ out_ty,
    double* __restrict__ out_tz,
    const int* __restrict__ cell_head,
    const int* __restrict__ next_particle,
    bool use_hash)
{
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= p.n) return;

    double pix = px[i], piy = py[i], piz = pz[i];
    double vix = vx[i], viy = vy[i], viz = vz[i];
    double wix = wx[i], wiy = wy[i], wiz = wz[i];

    int base = i * kMaxContacts;
    int local_ids[kMaxContacts];
    double local_tx[kMaxContacts];
    double local_ty[kMaxContacts];
    double local_tz[kMaxContacts];
    uint32_t touched = 0u;

    for (int s = 0; s < kMaxContacts; ++s) {
        local_ids[s] = c_ids_all[base + s];
        local_tx[s] = c_tx_all[base + s];
        local_ty[s] = c_ty_all[base + s];
        local_tz[s] = c_tz_all[base + s];
    }

    auto mark_touched = [&](int other_id) {
        for (int s = 0; s < kMaxContacts; ++s) {
            if (local_ids[s] == other_id) {
                touched |= (1u << s);
                return;
            }
        }
    };

    double fx = 0.0, fy = p.mass * kGravityY, fz = 0.0;
    double tx = 0.0, ty = 0.0, tz = 0.0;
    double r = p.radius;
    double two_r = 2.0 * r;
    double two_r_sq = two_r * two_r;

    // 5 enclosing boundary planes (contact ids -1..-5, 0 = empty slot).
    struct WallSpec { int id; double delta; double nx, ny, nz; };
    WallSpec walls[5] = {
        { -1, r - (piy - p.floor_y), 0.0,  1.0,  0.0 },
        { -2, r - (pix - p.min_x),   1.0,  0.0,  0.0 },
        { -3, r - (p.max_x - pix),  -1.0,  0.0,  0.0 },
        { -4, r - (piz - p.min_z),   0.0,  0.0,  1.0 },
        { -5, r - (p.max_z - piz),   0.0,  0.0, -1.0 },
    };
    for (int w = 0; w < 5; ++w) {
        if (walls[w].delta > 0.0) {
            apply_hertz_mindlin_contact(
                walls[w].id, true, walls[w].delta,
                walls[w].nx, walls[w].ny, walls[w].nz,
                r, p.r_star_sw, p.m_star_sw, p.e_star_sw, p.g_star_sw,
                p.beta, p.mu, p.dt,
                vix, viy, viz, 0.0, 0.0, 0.0,
                wix, wiy, wiz, 0.0, 0.0, 0.0,
                local_ids, local_tx, local_ty, local_tz,
                fx, fy, fz, tx, ty, tz);
            mark_touched(walls[w].id);
        }
    }

    // Sphere-sphere contacts (other_id = j + 1 so 0 remains "empty slot").
    if (!use_hash) {
        for (int j = 0; j < p.n; ++j) {
            if (j == i) continue;
            double dx = pix - px[j];
            double dy = piy - py[j];
            double dz = piz - pz[j];
            double d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= two_r_sq || d2 < 1e-18) continue;
            double d = sqrt(d2);
            double inv_d = 1.0 / d;
            double delta = two_r - d;
            int oid = j + 1;
            apply_hertz_mindlin_contact(
                oid, false, delta,
                dx * inv_d, dy * inv_d, dz * inv_d,
                r, p.r_star_ss, p.m_star_ss, p.e_star_ss, p.g_star_ss,
                p.beta, p.mu, p.dt,
                vix, viy, viz, vx[j], vy[j], vz[j],
                wix, wiy, wiz, wx[j], wy[j], wz[j],
                local_ids, local_tx, local_ty, local_tz,
                fx, fy, fz, tx, ty, tz);
            mark_touched(oid);
        }
    } else {
        int ix = (int)floor(pix / p.cell_size);
        int iy = (int)floor(piy / p.cell_size);
        int iz = (int)floor(piz / p.cell_size);
        for (int dzc = -1; dzc <= 1; ++dzc) {
            for (int dyc = -1; dyc <= 1; ++dyc) {
                for (int dxc = -1; dxc <= 1; ++dxc) {
                    int h = hash_cell(ix + dxc, iy + dyc, iz + dzc);
                    for (int j = cell_head[h]; j >= 0; j = next_particle[j]) {
                        if (j == i) continue;
                        double dx = pix - px[j];
                        double dy = piy - py[j];
                        double dz = piz - pz[j];
                        double d2 = dx * dx + dy * dy + dz * dz;
                        if (d2 >= two_r_sq || d2 < 1e-18) continue;
                        double d = sqrt(d2);
                        double inv_d = 1.0 / d;
                        double delta = two_r - d;
                        int oid = j + 1;
                        apply_hertz_mindlin_contact(
                            oid, false, delta,
                            dx * inv_d, dy * inv_d, dz * inv_d,
                            r, p.r_star_ss, p.m_star_ss, p.e_star_ss, p.g_star_ss,
                            p.beta, p.mu, p.dt,
                            vix, viy, viz, vx[j], vy[j], vz[j],
                            wix, wiy, wiz, wx[j], wy[j], wz[j],
                            local_ids, local_tx, local_ty, local_tz,
                            fx, fy, fz, tx, ty, tz);
                        mark_touched(oid);
                    }
                }
            }
        }
    }

    // Drop stale contact history entries no longer touching.
    for (int s = 0; s < kMaxContacts; ++s) {
        if (local_ids[s] != 0 && (touched & (1u << s)) == 0u) {
            local_ids[s] = 0;
            local_tx[s] = 0.0;
            local_ty[s] = 0.0;
            local_tz[s] = 0.0;
        }
        c_ids_all[base + s] = local_ids[s];
        c_tx_all[base + s] = local_tx[s];
        c_ty_all[base + s] = local_ty[s];
        c_tz_all[base + s] = local_tz[s];
    }

    out_fx[i] = fx;
    out_fy[i] = fy;
    out_fz[i] = fz;
    out_tx[i] = tx;
    out_ty[i] = ty;
    out_tz[i] = tz;
}

__global__ void dem_integrate_kernel(
    DemParams p,
    double* __restrict__ px,
    double* __restrict__ py,
    double* __restrict__ pz,
    double* __restrict__ vx,
    double* __restrict__ vy,
    double* __restrict__ vz,
    double* __restrict__ wx,
    double* __restrict__ wy,
    double* __restrict__ wz,
    const double* __restrict__ fx,
    const double* __restrict__ fy,
    const double* __restrict__ fz,
    const double* __restrict__ tx,
    const double* __restrict__ ty,
    const double* __restrict__ tz)
{
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= p.n) return;

    double dt = p.dt;
    double nvx = vx[i] + fx[i] * p.inv_mass * dt;
    double nvy = vy[i] + fy[i] * p.inv_mass * dt;
    double nvz = vz[i] + fz[i] * p.inv_mass * dt;

    double npx = px[i] + nvx * dt;
    double npy = py[i] + nvy * dt;
    double npz = pz[i] + nvz * dt;

    double nwx = wx[i] + tx[i] * p.inv_inertia * dt;
    double nwy = wy[i] + ty[i] * p.inv_inertia * dt;
    double nwz = wz[i] + tz[i] * p.inv_inertia * dt;

    vx[i] = nvx; vy[i] = nvy; vz[i] = nvz;
    px[i] = npx; py[i] = npy; pz[i] = npz;
    wx[i] = nwx; wy[i] = nwy; wz[i] = nwz;
}

__global__ void dem_ke_kernel(
    int n,
    double mass,
    double r_sq_04,
    const double* __restrict__ vx,
    const double* __restrict__ vy,
    const double* __restrict__ vz,
    const double* __restrict__ wx,
    const double* __restrict__ wy,
    const double* __restrict__ wz,
    double* __restrict__ out_ke)
{
    int i = blockIdx.x * blockDim.x + threadIdx.x;
    if (i >= n) return;
    double v2 = vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i];
    double w2 = wx[i] * wx[i] + wy[i] * wy[i] + wz[i] * wz[i];
    out_ke[i] = 0.5 * mass * (v2 + r_sq_04 * w2);
}

struct CudaDemSession {
    DemParams p{};
    double requested_step = 5e-4;
    int capacity = 0;
    bool initialized = false;

    double* d_px = nullptr;
    double* d_py = nullptr;
    double* d_pz = nullptr;
    double* d_vx = nullptr;
    double* d_vy = nullptr;
    double* d_vz = nullptr;
    double* d_wx = nullptr;
    double* d_wy = nullptr;
    double* d_wz = nullptr;
    double* d_fx = nullptr;
    double* d_fy = nullptr;
    double* d_fz = nullptr;
    double* d_tx = nullptr;
    double* d_ty = nullptr;
    double* d_tz = nullptr;
    int* d_c_ids = nullptr;
    double* d_c_tx = nullptr;
    double* d_c_ty = nullptr;
    double* d_c_tz = nullptr;
    double* d_ke = nullptr;
    int* d_cell_head = nullptr;
    int* d_next = nullptr;

    void free_buffers() {
        auto f = [](void* ptr) { if (ptr) cudaFree(ptr); };
        f(d_px); f(d_py); f(d_pz);
        f(d_vx); f(d_vy); f(d_vz);
        f(d_wx); f(d_wy); f(d_wz);
        f(d_fx); f(d_fy); f(d_fz);
        f(d_tx); f(d_ty); f(d_tz);
        f(d_c_ids); f(d_c_tx); f(d_c_ty); f(d_c_tz);
        f(d_ke); f(d_cell_head); f(d_next);
        d_px = d_py = d_pz = nullptr;
        d_vx = d_vy = d_vz = nullptr;
        d_wx = d_wy = d_wz = nullptr;
        d_fx = d_fy = d_fz = nullptr;
        d_tx = d_ty = d_tz = nullptr;
        d_c_ids = nullptr;
        d_c_tx = d_c_ty = d_c_tz = nullptr;
        d_ke = nullptr;
        d_cell_head = d_next = nullptr;
        capacity = 0;
    }

    bool ensure_capacity(int n) {
        if (n <= capacity && d_px != nullptr) return true;
        free_buffers();
        if (n <= 0) return true;
        size_t db = (size_t)n * sizeof(double);
        size_t cb_i = (size_t)n * kMaxContacts * sizeof(int);
        size_t cb_d = (size_t)n * kMaxContacts * sizeof(double);
        if (cudaMalloc(&d_px, db) != cudaSuccess ||
            cudaMalloc(&d_py, db) != cudaSuccess ||
            cudaMalloc(&d_pz, db) != cudaSuccess ||
            cudaMalloc(&d_vx, db) != cudaSuccess ||
            cudaMalloc(&d_vy, db) != cudaSuccess ||
            cudaMalloc(&d_vz, db) != cudaSuccess ||
            cudaMalloc(&d_wx, db) != cudaSuccess ||
            cudaMalloc(&d_wy, db) != cudaSuccess ||
            cudaMalloc(&d_wz, db) != cudaSuccess ||
            cudaMalloc(&d_fx, db) != cudaSuccess ||
            cudaMalloc(&d_fy, db) != cudaSuccess ||
            cudaMalloc(&d_fz, db) != cudaSuccess ||
            cudaMalloc(&d_tx, db) != cudaSuccess ||
            cudaMalloc(&d_ty, db) != cudaSuccess ||
            cudaMalloc(&d_tz, db) != cudaSuccess ||
            cudaMalloc(&d_c_ids, cb_i) != cudaSuccess ||
            cudaMalloc(&d_c_tx, cb_d) != cudaSuccess ||
            cudaMalloc(&d_c_ty, cb_d) != cudaSuccess ||
            cudaMalloc(&d_c_tz, cb_d) != cudaSuccess ||
            cudaMalloc(&d_ke, db) != cudaSuccess ||
            cudaMalloc(&d_cell_head, (size_t)kHashTableSize * sizeof(int)) != cudaSuccess ||
            cudaMalloc(&d_next, (size_t)n * sizeof(int)) != cudaSuccess) {
            free_buffers();
            return false;
        }
        capacity = n;
        return true;
    }
};

} // namespace

extern "C" {

int waken_cuda_dem_available(void) {
    int count = 0;
    if (cudaGetDeviceCount(&count) != cudaSuccess || count <= 0) {
        return 0;
    }
    return 1;
}

void* waken_cuda_dem_new(double radius, double density,
                         double cx, double cy, double cz,
                         double sx, double sy, double sz,
                         double friction, double restitution,
                         double young_modulus, double step_size) {
    if (!waken_cuda_dem_available()) return nullptr;
    auto* s = new CudaDemSession();
    DemParams& p = s->p;
    p.n = 0;
    p.radius = std::max(radius, 1e-4);
    p.mass = (4.0 / 3.0) * kPi * p.radius * p.radius * p.radius * std::max(density, 1.0);
    p.inv_mass = 1.0 / p.mass;
    p.inertia = 0.4 * p.mass * p.radius * p.radius;
    p.inv_inertia = 1.0 / p.inertia;
    p.mu = std::max(0.0, friction);

    double e = std::max(0.05, std::min(0.99, restitution));
    double ln_e = std::log(e);
    p.beta = -ln_e / std::sqrt(ln_e * ln_e + kPi * kPi);

    double E = std::max(young_modulus, 1e4);
    double nu = kPoisson;
    // Sphere-sphere: 1/E* = 2*(1-nu^2)/E, 1/G* = 2*(2-nu)*(1+nu)/G where G = E/(2*(1+nu)).
    p.e_star_ss = E / (2.0 * (1.0 - nu * nu));
    p.g_star_ss = E / (4.0 * (2.0 - nu) * (1.0 + nu));
    p.r_star_ss = p.radius * 0.5;
    p.m_star_ss = p.mass * 0.5;

    // Sphere-wall: rigid wall (E_wall -> infinity, R_wall -> infinity, m_wall -> infinity).
    p.e_star_sw = E / (1.0 - nu * nu);
    p.g_star_sw = E / (2.0 * (2.0 - nu) * (1.0 + nu));
    p.r_star_sw = p.radius;
    p.m_star_sw = p.mass;

    p.floor_y = cy - sy * 0.5;
    p.min_x = cx - sx * 0.5;
    p.max_x = cx + sx * 0.5;
    p.min_z = cz - sz * 0.5;
    p.max_z = cz + sz * 0.5;
    p.cell_size = p.radius * 2.05;

    s->requested_step = (step_size > 0.0) ? step_size : 5e-4;
    p.dt = std::min(s->requested_step, 2.5e-4);
    return s;
}

int waken_cuda_dem_set_particles(void* h, int n, const double* xyz_world) {
    if (!h || n < 0) return 1;
    auto* s = static_cast<CudaDemSession*>(h);
    s->p.n = n;
    if (n == 0) return 0;
    if (!xyz_world) return 1;
    if (!s->ensure_capacity(n)) return 2;

    std::vector<double> hx(n), hy(n), hz(n);
    for (int i = 0; i < n; ++i) {
        hx[i] = xyz_world[3 * i];
        hy[i] = xyz_world[3 * i + 1];
        hz[i] = xyz_world[3 * i + 2];
    }
    size_t db = (size_t)n * sizeof(double);
    size_t cb_i = (size_t)n * kMaxContacts * sizeof(int);
    size_t cb_d = (size_t)n * kMaxContacts * sizeof(double);

    if (cudaMemcpy(s->d_px, hx.data(), db, cudaMemcpyHostToDevice) != cudaSuccess ||
        cudaMemcpy(s->d_py, hy.data(), db, cudaMemcpyHostToDevice) != cudaSuccess ||
        cudaMemcpy(s->d_pz, hz.data(), db, cudaMemcpyHostToDevice) != cudaSuccess ||
        cudaMemset(s->d_vx, 0, db) != cudaSuccess ||
        cudaMemset(s->d_vy, 0, db) != cudaSuccess ||
        cudaMemset(s->d_vz, 0, db) != cudaSuccess ||
        cudaMemset(s->d_wx, 0, db) != cudaSuccess ||
        cudaMemset(s->d_wy, 0, db) != cudaSuccess ||
        cudaMemset(s->d_wz, 0, db) != cudaSuccess ||
        cudaMemset(s->d_c_ids, 0, cb_i) != cudaSuccess ||
        cudaMemset(s->d_c_tx, 0, cb_d) != cudaSuccess ||
        cudaMemset(s->d_c_ty, 0, cb_d) != cudaSuccess ||
        cudaMemset(s->d_c_tz, 0, cb_d) != cudaSuccess) {
        return 3;
    }
    if (cudaDeviceSynchronize() != cudaSuccess) return 4;
    return 0;
}

int waken_cuda_dem_initialize(void* h) {
    if (!h) return 1;
    auto* s = static_cast<CudaDemSession*>(h);
    s->initialized = true;
    return 0;
}

int waken_cuda_dem_advance(void* h, double duration) {
    if (!h) return 1;
    auto* s = static_cast<CudaDemSession*>(h);
    if (!s->initialized) return 2;
    if (s->p.n == 0 || duration <= 0.0) return 0;

    double target_dt = std::min(s->requested_step > 0.0 ? s->requested_step : 5e-4, 2.5e-4);
    int steps = std::max(1, (int)std::ceil(duration / target_dt));
    s->p.dt = duration / (double)steps;

    const int threads = 128;
    const int blocks = (s->p.n + threads - 1) / threads;
    const bool use_hash = s->p.n > 1024;

    for (int step = 0; step < steps; ++step) {
        if (use_hash) {
            cudaMemset(s->d_cell_head, 0xFF, (size_t)kHashTableSize * sizeof(int));
            dem_build_hash_kernel<<<blocks, threads>>>(
                s->p.n, s->p.cell_size, s->d_px, s->d_py, s->d_pz,
                s->d_cell_head, s->d_next);
        }
        dem_forces_kernel<<<blocks, threads>>>(
            s->p,
            s->d_px, s->d_py, s->d_pz,
            s->d_vx, s->d_vy, s->d_vz,
            s->d_wx, s->d_wy, s->d_wz,
            s->d_c_ids, s->d_c_tx, s->d_c_ty, s->d_c_tz,
            s->d_fx, s->d_fy, s->d_fz,
            s->d_tx, s->d_ty, s->d_tz,
            s->d_cell_head, s->d_next, use_hash);
        dem_integrate_kernel<<<blocks, threads>>>(
            s->p,
            s->d_px, s->d_py, s->d_pz,
            s->d_vx, s->d_vy, s->d_vz,
            s->d_wx, s->d_wy, s->d_wz,
            s->d_fx, s->d_fy, s->d_fz,
            s->d_tx, s->d_ty, s->d_tz);
    }

    cudaError_t err = cudaDeviceSynchronize();
    if (err != cudaSuccess) {
        std::fprintf(stderr, "[waken-dem-cuda] kernel error: %s\n", cudaGetErrorString(err));
        return 3;
    }
    return 0;
}

int waken_cuda_dem_count(void* h, uint64_t* out) {
    if (!h || !out) return 1;
    auto* s = static_cast<CudaDemSession*>(h);
    *out = (uint64_t)s->p.n;
    return 0;
}

int waken_cuda_dem_get_positions(void* h, double* out_xyz_world) {
    if (!h) return 1;
    auto* s = static_cast<CudaDemSession*>(h);
    int n = s->p.n;
    if (n == 0) return 0;
    if (!out_xyz_world) return 1;

    std::vector<double> hx(n), hy(n), hz(n);
    size_t db = (size_t)n * sizeof(double);
    if (cudaMemcpy(hx.data(), s->d_px, db, cudaMemcpyDeviceToHost) != cudaSuccess ||
        cudaMemcpy(hy.data(), s->d_py, db, cudaMemcpyDeviceToHost) != cudaSuccess ||
        cudaMemcpy(hz.data(), s->d_pz, db, cudaMemcpyDeviceToHost) != cudaSuccess) {
        return 2;
    }
    for (int i = 0; i < n; ++i) {
        out_xyz_world[3 * i] = hx[i];
        out_xyz_world[3 * i + 1] = hy[i];
        out_xyz_world[3 * i + 2] = hz[i];
    }
    return 0;
}

int waken_cuda_dem_kinetic_energy(void* h, double* out) {
    if (!h || !out) return 1;
    auto* s = static_cast<CudaDemSession*>(h);
    int n = s->p.n;
    if (n == 0) {
        *out = 0.0;
        return 0;
    }
    const int threads = 128;
    const int blocks = (n + threads - 1) / threads;
    double r_sq_04 = 0.4 * s->p.radius * s->p.radius;
    dem_ke_kernel<<<blocks, threads>>>(
        n, s->p.mass, r_sq_04,
        s->d_vx, s->d_vy, s->d_vz,
        s->d_wx, s->d_wy, s->d_wz,
        s->d_ke);
    if (cudaDeviceSynchronize() != cudaSuccess) return 2;

    std::vector<double> h_ke(n);
    if (cudaMemcpy(h_ke.data(), s->d_ke, (size_t)n * sizeof(double), cudaMemcpyDeviceToHost) != cudaSuccess) {
        return 3;
    }
    double sum = 0.0;
    for (int i = 0; i < n; ++i) sum += h_ke[i];
    *out = sum;
    return 0;
}

void waken_cuda_dem_free(void* h) {
    if (!h) return;
    auto* s = static_cast<CudaDemSession*>(h);
    s->free_buffers();
    delete s;
}

} // extern "C"

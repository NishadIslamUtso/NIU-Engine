#include "chrono_dem/physics/ChSystemDem.h"
#include "chrono/physics/ChSystemNSC.h"
#include "chrono/physics/ChBodyEasy.h"
#include "chrono/physics/ChContactMaterialNSC.h"
#include "chrono/solver/ChIterativeSolver.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <memory>
#include <vector>

// Use Chrono's GPU runtime synchronization (works for both CUDA and HIP)
#include "chrono/gpu/ChGpuRuntime.h"

// Direct C runtime declarations to avoid header conflict with ChGpuPrimitives.h
// (cudaDevAttrConcurrentManagedAccess = 89 verified in CUDA driver_types.h).
extern "C" {
    int cudaGetDeviceCount(int* count);
    int cudaGetDevice(int* device);
    int cudaDeviceGetAttribute(int* value, int attr, int device);
}
static constexpr int kCudaSuccess = 0;
static constexpr int kCudaDevAttrConcurrentManagedAccess = 89;

using namespace chrono;
using namespace chrono::dem;

// Project Chrono granular DEM behind a plain C ABI.
// On CUDA GPUs that support concurrent managed memory access (server/TCC),
// uses Chrono::DEM (GPU). On Windows WDDM consumer GPUs where
// `cudaDevAttrConcurrentManagedAccess == 0` (which faults with 0xC0000006 in
// `cudaMallocManaged`), automatically falls back to Project Chrono's native
// `ChSystemNSC` (DEM-C complementarity granular solver with exact static
// Coulomb friction cones + rolling/spinning resistance) in world Y-up coords.
//
// Coordinate mapping for GPU Chrono::DEM (Z-up) from world (Y-up):
//   dem = (world.x, -world.z, world.y)   (right-handed, preserved)
//   world = (dem.x, dem.z, -dem.y)

static bool HasConcurrentManagedCuda() {
    int count = 0;
    if (cudaGetDeviceCount(&count) != kCudaSuccess || count <= 0) return false;
    int dev = 0;
    if (cudaGetDevice(&dev) != kCudaSuccess) return false;
    int cma = 0;
    if (cudaDeviceGetAttribute(&cma, kCudaDevAttrConcurrentManagedAccess, dev) != kCudaSuccess) return false;
    return cma != 0;
}

struct Session {
    bool use_gpu_dem = false;
    std::unique_ptr<ChSystemDem> sys;
    std::unique_ptr<ChSystemNSC> nsc;
    std::shared_ptr<ChContactMaterialNSC> nsc_mat;
    std::vector<std::shared_ptr<ChBody>> nsc_grains;
    double radius = 0.05;
    double density = 2500.0;
    double step_size = 5e-4;
    double cx, cy, cz;       // world centre
    double sx, sy, sz;       // world sizes (sy = height)
    bool initialized = false;
};

static ChVector3f ToDem(double wx, double wy, double wz) {
    return ChVector3f(static_cast<float>(wx), static_cast<float>(-wz), static_cast<float>(wy));
}
static void ToWorld(const ChVector3f& p, double* out3) {
    out3[0] = p.x(); out3[1] = p.z(); out3[2] = -p.y();
}

extern "C" {

void* waken_dem_new(double radius, double density,
                    double cx, double cy, double cz,
                    double sx, double sy, double sz,
                    double friction, double restitution, double young_modulus,
                    double step_size) {
    try {
        auto* s = new Session();
        s->cx = cx; s->cy = cy; s->cz = cz; s->sx = sx; s->sy = sy; s->sz = sz;
        s->radius = radius; s->density = density; s->step_size = step_size;
        s->use_gpu_dem = HasConcurrentManagedCuda();

        if (!s->use_gpu_dem) {
            (void)young_modulus; // DEM-C complementarity is rigid-granular (no penalty stiffness needed)
            ChCollisionModel::SetDefaultSuggestedEnvelope(0.002);
            ChCollisionModel::SetDefaultSuggestedMargin(0.001);
            s->nsc = std::make_unique<ChSystemNSC>();
            s->nsc->SetGravitationalAcceleration(ChVector3d(0, -9.81, 0));
            s->nsc->SetCollisionSystemType(ChCollisionSystem::Type::BULLET);
            s->nsc->SetMinBounceSpeed(0.15);
            s->nsc->SetMaxPenetrationRecoverySpeed(0.4);
            if (auto* iter = s->nsc->GetSolver()->AsIterative()) {
                iter->SetMaxIterations(80);
            }

            s->nsc_mat = chrono_types::make_shared<ChContactMaterialNSC>();
            s->nsc_mat->SetFriction(static_cast<float>(friction));
            s->nsc_mat->SetRestitution(static_cast<float>(restitution));
            // Chrono NSC rolling/spinning friction parameters have units of meters.
            s->nsc_mat->SetRollingFriction(static_cast<float>(0.04 * radius));
            s->nsc_mat->SetSpinningFriction(static_cast<float>(0.02 * radius));

            // 5 fixed enclosing boxes whose inner faces match the exact domain box.
            const double t = 0.4;
            const double hx = sx * 0.5;
            const double hy = sy * 0.5;
            const double hz = sz * 0.5;
            auto add_wall = [&](double wx, double wy, double wz, double bx, double by, double bz) {
                auto w = std::make_shared<ChBodyEasyBox>(bx, by, bz, 2500.0, s->nsc_mat);
                w->SetPos(ChVector3d(wx, wy, wz));
                w->SetFixed(true);
                s->nsc->Add(w);
            };
            add_wall(cx, cy - hy - t * 0.5, cz, sx + t * 2.0, t, sz + t * 2.0); // floor
            add_wall(cx - hx - t * 0.5, cy, cz, t, sy + t, sz + t * 2.0);       // -X
            add_wall(cx + hx + t * 0.5, cy, cz, t, sy + t, sz + t * 2.0);       // +X
            add_wall(cx, cy, cz - hz - t * 0.5, sx + t * 2.0, sy + t, t);       // -Z
            add_wall(cx, cy, cz + hz + t * 0.5, sx + t * 2.0, sy + t, t);       // +Z
            return s;
        }

        // DEM box dims are (X, Y_dem=world Z size, Z_dem=world Y size=height), centred at mapped centre.
        ChVector3f dims(static_cast<float>(sx), static_cast<float>(sz), static_cast<float>(sy));
        ChVector3f centre = ToDem(cx, cy, cz);
        s->sys = std::make_unique<ChSystemDem>(static_cast<float>(radius), static_cast<float>(density), dims, centre);
        ChSystemDem& d = *s->sys;
        d.SetGravitationalAcceleration(ChVector3f(0, 0, -9.81f));
        // Material-based (Hertz-Mindlin) contacts FIRST (demo_DEM_force_network
        // order): without this call the Young moduli are IGNORED and stiffness
        // stays zero; setting material parameters before it gets reset.
        d.UseMaterialBasedModel(true);
        d.SetYoungModulus_SPH(young_modulus);
        d.SetYoungModulus_WALL(young_modulus);
        d.SetPoissonRatio_SPH(0.3);
        d.SetPoissonRatio_WALL(0.3);
        d.SetRestitution_SPH(static_cast<float>(restitution));
        d.SetRestitution_WALL(static_cast<float>(restitution));
        d.SetStaticFrictionCoeff_SPH2SPH(static_cast<float>(friction));
        d.SetStaticFrictionCoeff_SPH2WALL(static_cast<float>(friction));
        // No rolling-resistance model: matches demo_DEM_force_network, whose
        // material-model setup settles cleanly. Rolling coeffs are revisited
        // only with a measured diagnosis (a wrong-scale coeff can pump energy).
        d.SetFixedStepSize(static_cast<float>(step_size));
        d.SetFrictionMode(CHDEM_FRICTION_MODE::MULTI_STEP);
        d.SetTimeIntegrator(CHDEM_TIME_INTEGRATOR::EXTENDED_TAYLOR);
        d.SetVerbosity(CHDEM_VERBOSITY::QUIET);
        d.SetBDFixed(true);
        // Boundary planes (DEM coords): floor + 4 walls at domain inner faces.
        const float hx = static_cast<float>(sx) * 0.5f;
        const float hy = static_cast<float>(sz) * 0.5f;   // DEM Y extent = world Z size
        const float hz = static_cast<float>(sy) * 0.5f;   // DEM Z extent = world Y size
        const float ox = centre.x(), oy = centre.y(), oz = centre.z();
        d.CreateBCPlane(ChVector3f(ox, oy, oz - hz), ChVector3f(0, 0, 1), false);   // floor
        d.CreateBCPlane(ChVector3f(ox - hx, oy, oz), ChVector3f(1, 0, 0), false);
        d.CreateBCPlane(ChVector3f(ox + hx, oy, oz), ChVector3f(-1, 0, 0), false);
        d.CreateBCPlane(ChVector3f(ox, oy - hy, oz), ChVector3f(0, 1, 0), false);
        d.CreateBCPlane(ChVector3f(ox, oy + hy, oz), ChVector3f(0, -1, 0), false);
        return s;
    } catch (...) { return nullptr; }
}

int waken_dem_set_particles(void* h, int n, const double* xyz_world) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->use_gpu_dem) {
            for (auto& g : s->nsc_grains) {
                s->nsc->RemoveBody(g);
            }
            s->nsc_grains.clear();
            s->nsc_grains.reserve(n);
            for (int i = 0; i < n; ++i) {
                auto b = std::make_shared<ChBodyEasySphere>(s->radius, s->density, s->nsc_mat);
                b->SetPos(ChVector3d(xyz_world[3 * i], xyz_world[3 * i + 1], xyz_world[3 * i + 2]));
                s->nsc->Add(b);
                s->nsc_grains.push_back(b);
            }
            return 0;
        }
        std::vector<ChVector3f> pts;
        pts.reserve(n);
        for (int i = 0; i < n; ++i) {
            pts.push_back(ToDem(xyz_world[3 * i], xyz_world[3 * i + 1], xyz_world[3 * i + 2]));
        }
        s->sys->SetParticles(pts);
        // Sync 1: ensure particle data is uploaded to GPU before simulation
        gpuDeviceSynchronize();
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_initialize(void* h) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->use_gpu_dem) {
            s->initialized = true;
            return 0;
        }
        s->sys->Initialize();
        s->initialized = true;
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_advance(void* h, double duration) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->initialized) return 2;
        if (!s->use_gpu_dem) {
            const double raw_step = (s->step_size > 0.0) ? s->step_size : 5e-4;
            const double step = std::clamp(raw_step * 5.0, 2.0e-3, 4.0e-3);
            const int steps = std::max(1, static_cast<int>(std::ceil(duration / step)));
            const double dt = duration / static_cast<double>(steps);
            for (int i = 0; i < steps; ++i) {
                s->nsc->DoStepDynamics(dt);
            }
            return 0;
        }
        s->sys->AdvanceSimulation(static_cast<float>(duration));
        // Sync 2: ensure GPU simulation completes before reading back results
        gpuDeviceSynchronize();
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_count(void* h, uint64_t* out) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->use_gpu_dem) {
            *out = static_cast<uint64_t>(s->nsc_grains.size());
            return 0;
        }
        *out = static_cast<uint64_t>(s->sys->GetNumParticles());
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_get_positions(void* h, double* out_xyz_world) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->use_gpu_dem) {
            const size_t n = s->nsc_grains.size();
            for (size_t i = 0; i < n; ++i) {
                const ChVector3d p = s->nsc_grains[i]->GetPos();
                out_xyz_world[3 * i] = p.x();
                out_xyz_world[3 * i + 1] = p.y();
                out_xyz_world[3 * i + 2] = p.z();
            }
            return 0;
        }
        const size_t n = s->sys->GetNumParticles();
        // Sync: ensure GPU data is ready before reading
        gpuDeviceSynchronize();
        for (size_t i = 0; i < n; ++i) {
            ToWorld(s->sys->GetParticlePosition(static_cast<int>(i)), out_xyz_world + 3 * i);
        }
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_kinetic_energy(void* h, double* out) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->use_gpu_dem) {
            double total_ke = 0.0;
            const double i_factor = 0.4 * s->radius * s->radius; // solid sphere I = 2/5 m r^2
            for (const auto& b : s->nsc_grains) {
                const double m = b->GetMass();
                const ChVector3d v = b->GetPosDt();
                const ChVector3d w = b->GetAngVelLocal();
                total_ke += 0.5 * m * (v.Length2() + i_factor * w.Length2());
            }
            *out = total_ke;
            return 0;
        }
        // Sync: ensure GPU data is ready before reading
        gpuDeviceSynchronize();
        *out = static_cast<double>(s->sys->GetParticlesKineticEnergy());
        return 0;
    } catch (...) { return 1; }
}

const char* waken_dem_backend(void* h) {
    if (!h) return "none";
    auto* s = static_cast<Session*>(h);
    return s->use_gpu_dem ? "chrono_dem_gpu_cuda" : "chrono_nsc_dem_c";
}

int waken_dem_free(void* h) {
    delete static_cast<Session*>(h);
    return 0;
}

}  // extern "C"

#include "chrono_dem/physics/ChSystemDem.h"
#include <cstdint>
#include <memory>
#include <vector>

// Use Chrono's GPU runtime synchronization (works for both CUDA and HIP)
#include "chrono/gpu/ChGpuRuntime.h"

using namespace chrono;
using namespace chrono::dem;

// Chrono::DEM (GPU granular) behind a plain C ABI.
// Coordinate mapping: the world is Y-up, Chrono::DEM is Z-up.
//   dem = (world.x, -world.z, world.y)   (right-handed, preserved)
//   world = (dem.x, dem.z, -dem.y)
// The domain box is fixed with boundary planes on floor + 4 sides, so
// grains stay inside the configured box.

struct Session {
    std::unique_ptr<ChSystemDem> sys;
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
        s->sys->Initialize();
        s->initialized = true;
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_advance(void* h, double duration) {
    try {
        auto* s = static_cast<Session*>(h);
        if (!s->initialized) return 2;
        s->sys->AdvanceSimulation(static_cast<float>(duration));
        // Sync 2: ensure GPU simulation completes before reading back results
        gpuDeviceSynchronize();
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_count(void* h, uint64_t* out) {
    try {
        auto* s = static_cast<Session*>(h);
        *out = static_cast<uint64_t>(s->sys->GetNumParticles());
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_get_positions(void* h, double* out_xyz_world) {
    try {
        auto* s = static_cast<Session*>(h);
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
        // Sync: ensure GPU data is ready before reading
        gpuDeviceSynchronize();
        *out = static_cast<double>(s->sys->GetParticlesKineticEnergy());
        return 0;
    } catch (...) { return 1; }
}

int waken_dem_free(void* h) {
    delete static_cast<Session*>(h);
    return 0;
}

}  // extern "C"

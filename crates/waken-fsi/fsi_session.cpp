// waken-fsi session shim: stateful Chrono::FSI (SPH) session behind a small C ABI.
//
// Pattern follows the upstream demo_FSI-SPH_ObjectDrop (BSD-3, Project Chrono):
// ChSystemNSC + ChFsiProblemCartesian, fluid block via Construct, rigid boxes
// added with BCE markers generated from their collision geometry, stepped with
// DoStepDynamics. Coordinates are Chrono-native Z-up (x,y horizontal, z up);
// callers in the Y-up world (waken-core) map exactly as waken-dem does.
//
// Two-way coupling: SPH fluid forces act on the rigid bodies inside Chrono
// (readable via sphs_body_force), and body motion displaces the fluid.

#include <memory>
#include <unordered_map>

#include "chrono/physics/ChSystemNSC.h"
#include "chrono_fsi/sph/ChFsiProblemSPH.h"

using namespace chrono;
using namespace chrono::fsi;
using namespace chrono::fsi::sph;

namespace {

struct Session {
    std::unique_ptr<ChSystemNSC> mbs;
    std::unique_ptr<ChFsiProblemCartesian> fsi;
    std::unordered_map<unsigned long long, std::shared_ptr<ChBody>> bodies;
};

Session* as_session(void* s) {
    return static_cast<Session*>(s);
}

}  // namespace

extern "C" {

void* sphs_new(double spacing, double step_size, double max_velocity) {
    try {
        auto session = std::make_unique<Session>();
        session->mbs = std::make_unique<ChSystemNSC>();
        session->mbs->SetCollisionSystemType(ChCollisionSystem::Type::BULLET);

        session->fsi = std::make_unique<ChFsiProblemCartesian>(spacing, session->mbs.get());
        session->fsi->SetVerbose(false);
        session->fsi->SetGravitationalAcceleration(ChVector3d(0, 0, -9.8));
        session->fsi->SetStepSizeCFD(step_size);
        session->fsi->SetStepsizeMBD(step_size);

        ChFsiFluidSystemSPH::FluidProperties fluid_props;
        fluid_props.density = 1000;
        fluid_props.viscosity = 1;
        session->fsi->SetCfdSPH(fluid_props);

        ChFsiFluidSystemSPH::SPHParameters sph_params;
        sph_params.integration_scheme = IntegrationScheme::RK2;
        sph_params.num_bce_layers = 4;
        sph_params.initial_spacing = spacing;
        sph_params.d0_multiplier = 1;
        sph_params.max_velocity = max_velocity;
        sph_params.shifting_method = ShiftingMethod::XSPH;
        sph_params.shifting_xsph_eps = 0.5;
        sph_params.artificial_viscosity = 0.03;
        sph_params.eos_type = EosType::TAIT;
        sph_params.use_consistent_gradient_discretization = false;
        sph_params.use_consistent_laplacian_discretization = false;
        sph_params.num_proximity_search_steps = 1;
        sph_params.use_delta_sph = true;
        sph_params.delta_sph_coefficient = 0.1;
        sph_params.use_variable_time_step = false;
        sph_params.boundary_method = BoundaryMethod::ADAMI;
        sph_params.viscosity_method = ViscosityMethod::ARTIFICIAL_UNILATERAL;
        session->fsi->SetSPHParameters(sph_params);

        return session.release();
    } catch (...) {
        return nullptr;
    }
}

// Add a rigid box (Chrono Z-up coords). Returns 0 on success, negative on error.
int sphs_add_box(void* s,
                 unsigned long long id,
                 double px, double py, double pz,
                 double sx, double sy, double sz,
                 double qw, double qx, double qy, double qz,
                 double mass) {
    try {
        Session* session = as_session(s);
        ChVector3d size(sx, sy, sz);
        ChBox box(size);
        ChMatrix33d inertia = mass * box.GetGyration();

        auto geometry = chrono_types::make_shared<utils::ChBodyGeometry>();
        geometry->materials.push_back(ChContactMaterialData());
        geometry->coll_boxes.push_back(utils::ChBodyGeometry::BoxShape(VNULL, QUNIT, box));

        auto body = chrono_types::make_shared<ChBody>();
        body->SetPos(ChVector3d(px, py, pz));
        body->SetRot(ChQuaternion(qw, qx, qy, qz));
        body->SetMass(mass);
        body->SetInertia(inertia);
        body->SetFixed(false);
        body->EnableCollision(false);
        session->mbs->AddBody(body);

        session->fsi->AddRigidBody(body, geometry, true, true);
        session->bodies[id] = body;
        return 0;
    } catch (...) {
        return -1;
    }
}

// Create the fluid block + tank boundaries. Domain is centered on the origin
// in x/y (matching the upstream demo convention); origin is the bottom point.
// All sides are bounded except the top (+Z, open surface).
int sphs_construct(void* s, double dx, double dy, double dz, double ox, double oy, double oz) {
    try {
        Session* session = as_session(s);
        session->fsi->Construct(ChVector3d(dx, dy, dz), ChVector3d(ox, oy, oz), BoxSide::ALL & ~BoxSide::Z_POS);
        return 0;
    } catch (...) {
        return -2;
    }
}

int sphs_initialize(void* s) {
    try {
        as_session(s)->fsi->Initialize();
        return 0;
    } catch (...) {
        return -3;
    }
}

int sphs_step(void* s, double meta_dt) {
    try {
        as_session(s)->fsi->DoStepDynamics(meta_dt);
        return 0;
    } catch (...) {
        return -4;
    }
}

int sphs_body_pose(void* s, unsigned long long id, double* pos3, double* quat4_wxyz) {
    try {
        Session* session = as_session(s);
        auto it = session->bodies.find(id);
        if (it == session->bodies.end())
            return -5;
        ChVector3d p = it->second->GetPos();
        ChQuaternion q = it->second->GetRot();
        pos3[0] = p.x();
        pos3[1] = p.y();
        pos3[2] = p.z();
        quat4_wxyz[0] = q.e0();
        quat4_wxyz[1] = q.e1();
        quat4_wxyz[2] = q.e2();
        quat4_wxyz[3] = q.e3();
        return 0;
    } catch (...) {
        return -6;
    }
}

int sphs_body_vel(void* s, unsigned long long id, double* vel3) {
    try {
        Session* session = as_session(s);
        auto it = session->bodies.find(id);
        if (it == session->bodies.end())
            return -5;
        ChVector3d v = it->second->GetPosDt();
        vel3[0] = v.x();
        vel3[1] = v.y();
        vel3[2] = v.z();
        return 0;
    } catch (...) {
        return -6;
    }
}

// FSI fluid force applied to the body (absolute frame, at body COM).
int sphs_body_force(void* s, unsigned long long id, double* force3) {
    try {
        Session* session = as_session(s);
        auto it = session->bodies.find(id);
        if (it == session->bodies.end())
            return -5;
        const ChVector3d& f = session->fsi->GetFsiBodyForce(it->second);
        force3[0] = f.x();
        force3[1] = f.y();
        force3[2] = f.z();
        return 0;
    } catch (...) {
        return -6;
    }
}

void sphs_free(void* s) {
    delete as_session(s);
}

}  // extern "C"

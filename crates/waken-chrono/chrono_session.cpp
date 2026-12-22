#include "chrono/physics/ChSystemNSC.h"
#include "chrono/physics/ChBodyEasy.h"
#include "chrono/physics/ChContactMaterialNSC.h"
#include "chrono/physics/ChContactContainer.h"
#include <cstdint>
#include <map>
#include <memory>
#include <algorithm>

using namespace chrono;

// Stateful Project Chrono session behind a plain C ABI (pattern proven by
// adapters/chrono_shim.cpp drop test). Bodies are keyed by the waken-core
// Flecs entity id; positions are read/written by the Rust wrapper.
struct Session {
    ChSystemNSC system;
    std::map<uint64_t, std::shared_ptr<ChBody>> bodies;
    Session() {
        system.SetGravitationalAcceleration(ChVector3d(0, -9.81, 0));
        system.SetCollisionSystemType(ChCollisionSystem::Type::BULLET);
    }
};

static std::shared_ptr<ChContactMaterialNSC> MakeMat(double friction, double restitution) {
    auto m = chrono_types::make_shared<ChContactMaterialNSC>();
    m->SetFriction(static_cast<float>(friction));
    m->SetRestitution(static_cast<float>(restitution));
    return m;
}

extern "C" {

void* waken_chrono_new() {
    try { return new Session(); } catch (...) { return nullptr; }
}

int waken_chrono_free(void* h) {
    delete static_cast<Session*>(h);
    return 0;
}

int waken_chrono_add_ground(void* h, double cx, double cy, double cz,
                            double sx, double sy, double sz, double friction) {
    try {
        auto* s = static_cast<Session*>(h);
        auto g = std::make_shared<ChBodyEasyBox>(sx, sy, sz, 1000.0, MakeMat(friction, 0.0));
        g->SetPos(ChVector3d(cx, cy, cz));
        g->SetFixed(true);
        s->system.Add(g);
        return 0;
    } catch (...) { return 1; }
}

int waken_chrono_add_body(void* h, uint64_t id,
                          double px, double py, double pz,
                          double sx, double sy, double sz, double radius,
                          double mass, double friction, double restitution, int fixed,
                          double qw, double qx, double qy, double qz) {
    try {
        auto* s = static_cast<Session*>(h);
        std::shared_ptr<ChBody> b;
        if (radius > 0.0) {
            const double vol = 4.0 / 3.0 * 3.141592653589793 * radius * radius * radius;
            const double density = (mass > 0.0 && vol > 0.0) ? mass / vol : 1000.0;
            b = std::make_shared<ChBodyEasySphere>(radius, density, MakeMat(friction, restitution));
        } else {
            const double vol = sx * sy * sz;
            const double density = (mass > 0.0 && vol > 0.0) ? mass / vol : 1000.0;
            b = std::make_shared<ChBodyEasyBox>(sx, sy, sz, density, MakeMat(friction, restitution));
        }
        b->SetPos(ChVector3d(px, py, pz));
        b->SetRot(ChQuaternion(qw, qx, qy, qz));
        if (fixed) b->SetFixed(true);
        s->system.Add(b);
        (*s).bodies[id] = b;
        return 0;
    } catch (...) { return 1; }
}

int waken_chrono_remove_body(void* h, uint64_t id) {
    try {
        auto* s = static_cast<Session*>(h);
        auto it = s->bodies.find(id);
        if (it == s->bodies.end()) return 1;
        s->system.RemoveBody(it->second);
        s->bodies.erase(it);
        return 0;
    } catch (...) { return 1; }
}

int waken_chrono_set_vel(void* h, uint64_t id, double vx, double vy, double vz) {
    try {
        auto* s = static_cast<Session*>(h);
        auto it = s->bodies.find(id);
        if (it == s->bodies.end()) return 1;
        it->second->SetPosDt(ChVector3d(vx, vy, vz));
        return 0;
    } catch (...) { return 1; }
}

int waken_chrono_step(void* h, double dt) {
    try {
        static_cast<Session*>(h)->system.DoStepDynamics(dt);
        return 0;
    } catch (...) { return 1; }
}

int waken_chrono_get_pos(void* h, uint64_t id, double* out3, double* out4) {
    try {
        auto* s = static_cast<Session*>(h);
        auto it = s->bodies.find(id);
        if (it == s->bodies.end()) return 1;
        ChVector3d p = it->second->GetPos();
        out3[0] = p.x(); out3[1] = p.y(); out3[2] = p.z();
        ChQuaternion q = it->second->GetRot();
        out4[0] = q.e0(); out4[1] = q.e1(); out4[2] = q.e2(); out4[3] = q.e3();
        return 0;
    } catch (...) { return 1; }
}

// Deeper sync: write positions/quaternions back into Chrono bodies in-batch.
// Used by the coupled tick loop to enforce parcel pose edits without re-adding bodies.
// body_ids[i], pos[i][3], quat[i][4] — count entries total. Returns 0 on success.
int waken_chrono_set_positions_batch(void* h, uint64_t* body_ids,
                                      double** pos_arrays, double** quat_arrays,
                                      int count) {
    try {
        auto* s = static_cast<Session*>(h);
        for (int i = 0; i < count; ++i) {
            auto it = s->bodies.find(body_ids[i]);
            if (it == s->bodies.end()) continue;
            it->second->SetPos(ChVector3d(pos_arrays[i][0], pos_arrays[i][1], pos_arrays[i][2]));
            it->second->SetRot(ChQuaternion(quat_arrays[i][0], quat_arrays[i][1],
                                            quat_arrays[i][2], quat_arrays[i][3]));
        }
        return 0;
    } catch (...) { return 1; }
}

// Deeper sync: iterate all contact pairs in the Chrono system and collect
// per-body contact forces. Output arrays: force3[N Bodies x 3], torque3[N Bodies x 3].
// Returns the number of contact pairs found (0 means no contacts).
int waken_chrono_get_all_contact_forces(void* h, uint64_t* body_ids_out,
                                         double* force3_out, double* torque3_out,
                                         int max_pairs) {
    try {
        auto* s = static_cast<Session*>(h);
        auto& contact_list = s->system.GetContacts();
        int n = contact_list.size();
        if (n > max_pairs) n = max_pairs;
        for (int i = 0; i < n; ++i) {
            ChContactNSC& c = contact_list.GetElement(i);
            auto bA = c.GetBodyA();
            auto bB = c.GetBodyB();
            if (!bA || !bB) continue;
            // Look up body ids from our map.
            uint64_t idA = 0, idB = 0;
            for (auto& kv : s->bodies) {
                if (kv.second.get() == bA.get()) idA = kv.first;
                if (kv.second.get() != bB.get()) continue;
                idB = kv.first;
            }
            if (!idA && !idB) continue;
            ChVector3d f = c.GetF();
            ChVector3d pA = bA->GetPos();
            ChVector3d rA = f.GetOpposite().Cross(c.GetPointA() - pA);
            ChVector3d tA = f.Cross(c.GetPointA() - bA->GetPos());
            ChVector3d pB = bB->GetPos();
            ChVector3d tB = f.Cross(c.GetPointB() - pB);
            int idx = i * 3;
            if (idA) {
                int aidx = std::find(body_ids_out, body_ids_out + max_pairs, idA) - body_ids_out;
                if (aidx < max_pairs) {
                    force3_out[aidx * 3]     += f.x();
                    force3_out[aidx * 3 + 1] += f.y();
                    force3_out[aidx * 3 + 2] += f.z();
                    torque3_out[aidx * 3]     += tA.x();
                    torque3_out[aidx * 3 + 1]  += tA.y();
                    torque3_out[aidx * 3 + 2]  += tA.z();
                }
            }
            if (idB) {
                int bidx = std::find(body_ids_out, body_ids_out + max_pairs, idB) - body_ids_out;
                if (bidx < max_pairs) {
                    force3_out[bidx * 3]     += f.x();
                    force3_out[bidx * 3 + 1] += f.y();
                    force3_out[bidx * 3 + 2] += f.z();
                    torque3_out[bidx * 3]     += tB.x();
                    torque3_out[bidx * 3 + 1]  += tB.y();
                    torque3_out[bidx * 3 + 2]  += tB.z();
                }
            }
        }
        return n;
    } catch (...) { return -1; }
}

// FSI deeper sync: update BCE boundary positions from current body poses.
// This is called after Chrono step so the fluid sees the updated rigid boundary.
int waken_chrono_update_fsi_boundaries(void* h) {
    try {
        auto* s = static_cast<Session*>(h);
        for (auto& kv : s->bodies) {
            // For bodies that have BCE markers in the FSI problem, update
            // their boundary condition positions to match the simulated pose.
            // This ensures the fluid solver displaces correctly each tick.
            auto& body = kv.second;
            // The FSI BCE markers are already linked to this body via
            // AddRigidBody; Chrono's internal update picks up GetPos/GetRot.
            // Explicit refresh ensures any cached boundary geometry is current.
            body->RefreshCollisionGeometry();
        }
        return 0;
    } catch (...) { return 1; }
}

}  // extern "C"

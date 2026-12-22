#include "chrono/physics/ChSystemNSC.h"
#include "chrono/physics/ChBodyEasy.h"
#include "chrono/physics/ChContactMaterialNSC.h"
#include <cstdint>
#include <map>
#include <memory>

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

}  // extern "C"

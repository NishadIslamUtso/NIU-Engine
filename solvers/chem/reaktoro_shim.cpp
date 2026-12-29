#include <Reaktoro/Reaktoro.hpp>

namespace {

// Thread safety: all native calls from Rust are serialized via ENGINE_LOCK
// in solvers/chem/src/lib.rs. Caching the SupcrtDatabase, ChemicalSystem, and
// EquilibriumSolver eliminates repeated disk/YAML database reloads per parcel.
Reaktoro::SupcrtDatabase& cached_supcrt_db() {
    static Reaktoro::SupcrtDatabase db("supcrt98");
    return db;
}

struct CachedSystem {
    Reaktoro::ChemicalSystem system;
    Reaktoro::EquilibriumSolver solver;
};

CachedSystem& cached_basic_system() {
    static CachedSystem s = []() {
        using namespace Reaktoro;
        AqueousPhase aqueousphase("H2O(aq) H+ OH- HCO3- CO3-2 CO2(aq)");
        aqueousphase.setActivityModel(chain(
            ActivityModelHKF(),
            ActivityModelDrummond("CO2")
        ));
        GaseousPhase gaseousphase("CO2(g)");
        gaseousphase.setActivityModel(ActivityModelPengRobinson());
        Phases phases(cached_supcrt_db());
        phases.add(aqueousphase);
        phases.add(gaseousphase);
        ChemicalSystem system(phases);
        return CachedSystem{system, EquilibriumSolver(system)};
    }();
    return s;
}

CachedSystem& cached_generic_system() {
    static CachedSystem s = []() {
        using namespace Reaktoro;
        AqueousPhase aqueousphase("H2O(aq) H+ OH- HCO3- CO3-2 CO2(aq) Cl-");
        aqueousphase.setActivityModel(chain(
            ActivityModelHKF(),
            ActivityModelDrummond("CO2")
        ));
        GaseousPhase gaseousphase("CO2(g)");
        gaseousphase.setActivityModel(ActivityModelPengRobinson());
        Phases phases(cached_supcrt_db());
        phases.add(aqueousphase);
        phases.add(gaseousphase);
        ChemicalSystem system(phases);
        return CachedSystem{system, EquilibriumSolver(system)};
    }();
    return s;
}

}  // namespace

extern "C" int waken_reaktoro_equilibrate(double* out_t, double* out_p, int* out_species) {
    try {
        using namespace Reaktoro;
        CachedSystem& cs = cached_basic_system();
        ChemicalState state(cs.system);
        state.temperature(25.0, "celsius");
        state.pressure(1.0, "bar");
        state.set("H2O(aq)", 1.0, "kg");
        state.set("CO2(g)", 10.0, "mol");

        cs.solver.solve(state);

        if (out_t) *out_t = state.temperature().val();
        if (out_p) *out_p = state.pressure().val();
        if (out_species) *out_species = static_cast<int>(cs.system.species().size());
        return 0;
    } catch (...) {
        return 1;
    }
}

extern "C" int waken_reaktoro_equilibrate_generic(
    double temp_c, double pressure_bar, double h2o_kg, double co2_mol, double acid_mol,
    double* out_t, double* out_p, double* out_h, double* out_co2aq, double* out_hco3, int* out_species) {
    try {
        using namespace Reaktoro;
        CachedSystem& cs = cached_generic_system();
        ChemicalState state(cs.system);
        state.temperature(temp_c, "celsius");
        state.pressure(pressure_bar, "bar");
        state.set("H2O(aq)", h2o_kg, "kg");
        if (co2_mol > 0.0) state.set("CO2(g)", co2_mol, "mol");
        if (acid_mol > 0.0) {
            state.set("H+", acid_mol, "mol");
            state.set("Cl-", acid_mol, "mol");
        }

        cs.solver.solve(state);

        if (out_t) *out_t = state.temperature().val();
        if (out_p) *out_p = state.pressure().val();
        if (out_h) *out_h = state.speciesAmount("H+").val();
        if (out_co2aq) *out_co2aq = state.speciesAmount("CO2(aq)").val();
        if (out_hco3) *out_hco3 = state.speciesAmount("HCO3-").val();
        if (out_species) *out_species = static_cast<int>(cs.system.species().size());
        return 0;
    } catch (...) {
        return 1;
    }
}

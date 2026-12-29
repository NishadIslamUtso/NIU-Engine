#ifndef WAKEN_DEM_CUDA_KERNEL_H
#define WAKEN_DEM_CUDA_KERNEL_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Plain C ABI for Waken's explicit-cudaMalloc CUDA sm_86 Hertz-Mindlin DEM solver.
// Zero Chrono headers and zero CUDA headers so callers never hit float3/double3 conflicts.
// Works natively on Windows WDDM consumer GPUs where cudaDevAttrConcurrentManagedAccess == 0.
int   waken_cuda_dem_available(void);
void* waken_cuda_dem_new(double radius, double density,
                         double cx, double cy, double cz,
                         double sx, double sy, double sz,
                         double friction, double restitution,
                         double young_modulus, double step_size);
int   waken_cuda_dem_set_particles(void* h, int n, const double* xyz_world);
int   waken_cuda_dem_initialize(void* h);
int   waken_cuda_dem_advance(void* h, double duration);
int   waken_cuda_dem_count(void* h, uint64_t* out);
int   waken_cuda_dem_get_positions(void* h, double* out_xyz_world);
int   waken_cuda_dem_kinetic_energy(void* h, double* out);
void  waken_cuda_dem_free(void* h);

#ifdef __cplusplus
}
#endif

#endif // WAKEN_DEM_CUDA_KERNEL_H

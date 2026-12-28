import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

export interface CachedAssetMesh {
  group: THREE.Group;
  boundsText: string;
  meshCount: number;
  triCount: number;
}

const meshCache = new Map<string, CachedAssetMesh>();
const gltfLoader = new GLTFLoader();
const objLoader = new OBJLoader();
const fbxLoader = new FBXLoader();
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');

// Ensure FBXLoader can handle embedded textures
// fbxLoader.setTextureLoader(null); // Method not in types; we handle textures manually

function finalizeImportedGroup(raw: THREE.Group): CachedAssetMesh {
  const wrapper = new THREE.Group();
  raw.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(raw);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  let autoScale = 1;
  if (maxDim > 8) {
    autoScale = 2.4 / maxDim;
  } else if (maxDim < 0.2) {
    autoScale = 1.2 / maxDim;
  }

  raw.scale.multiplyScalar(autoScale);
  raw.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(raw);
  const scaledCenter = new THREE.Vector3();
  const scaledSize = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  scaledBox.getSize(scaledSize);

  raw.position.x -= scaledCenter.x;
  raw.position.z -= scaledCenter.z;
  raw.position.y -= scaledBox.min.y;
  wrapper.add(raw);

  let meshCount = 0;
  let triCount = 0;
  wrapper.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      meshCount++;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (mesh.geometry) {
        const idx = mesh.geometry.getIndex();
        const pos = mesh.geometry.getAttribute('position');
        if (idx) {
          triCount += Math.floor(idx.count / 3);
        } else if (pos) {
          triCount += Math.floor(pos.count / 3);
        }
      }
      if (!mesh.material) {
        mesh.material = new THREE.MeshStandardMaterial({
          color: '#9BA4B0',
          roughness: 0.72,
          metalness: 0.12,
        });
      }
    }
  });

  const boundsText = `${scaledSize.x.toFixed(2)} × ${scaledSize.y.toFixed(2)} × ${scaledSize.z.toFixed(2)} m · ${triCount} tris`;
  return { group: wrapper, boundsText, meshCount, triCount };
}

export async function parseFbxGroup(file: File): Promise<THREE.Group> {
  const buffer = await file.arrayBuffer();
  return new Promise<THREE.Group>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('FBX parse timed out (external resources?)')), 8000);
    const loader = fbxLoader as unknown as {
      parse: (
        data: ArrayBuffer,
        path: string,
        onLoad: (g: THREE.Group) => void,
        onError?: (e: unknown) => void
      ) => void;
    };
    loader.parse(
      buffer,
      '',
      (res) => {
        clearTimeout(timer);
        // Process embedded textures and fix skinned meshes
        processFbxEmbeddedTextures(res);
        fixSkinnedMeshes(res);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('FBX parse failed'));
      }
    );
  });
}

/** Type guard for Mesh */
function isMesh(obj: THREE.Object3D & { isMesh?: boolean }): obj is THREE.Mesh {
  return obj.isMesh === true;
}

/** Type guard for SkinnedMesh */
function isSkinnedMesh(obj: THREE.Object3D & { isSkinnedMesh?: boolean }): obj is THREE.SkinnedMesh {
  return obj.isSkinnedMesh === true;
}

/** Type guard for Bone */
function isBone(obj: THREE.Object3D & { isBone?: boolean }): obj is THREE.Bone {
  return obj.isBone === true;
}

/** Extended material type with all texture map properties */
interface ExtendedMaterial extends THREE.MeshStandardMaterial {
  gradientMap?: THREE.Texture;
  specularMap?: THREE.Texture;
  sheenColorMap?: THREE.Texture;
  sheenRoughnessMap?: THREE.Texture;
  anisotropyMap?: THREE.Texture;
  clearcoatMap?: THREE.Texture;
  clearcoatRoughnessMap?: THREE.Texture;
  clearcoatNormalMap?: THREE.Texture;
  transmissionMap?: THREE.Texture;
  thicknessMap?: THREE.Texture;
  iridescenceMap?: THREE.Texture;
  iridescenceThicknessMap?: THREE.Texture;
}

/** Extract embedded textures from FBX and convert to data URIs */
function processFbxEmbeddedTextures(group: THREE.Group): void {
  group.traverse((obj) => {
    if (isMesh(obj) && obj.material) {
      const mesh = obj;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((mat: THREE.Material) => {
        const material = mat as ExtendedMaterial;
        // Handle map textures that might have blob: URLs
        if (material.map && material.map.image) {
          ensureTextureDataUri(material.map);
        }
        if (material.normalMap && material.normalMap.image) {
          ensureTextureDataUri(material.normalMap);
        }
        if (material.roughnessMap && material.roughnessMap.image) {
          ensureTextureDataUri(material.roughnessMap);
        }
        if (material.metalnessMap && material.metalnessMap.image) {
          ensureTextureDataUri(material.metalnessMap);
        }
        if (material.emissiveMap && material.emissiveMap.image) {
          ensureTextureDataUri(material.emissiveMap);
        }
      });
    }
  });
}

/** Convert texture image to data URI if it's a blob: URL or external reference */
function ensureTextureDataUri(texture: THREE.Texture): void {
  if (!texture.image) return;
  
  const img = texture.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  
  // If image src is a blob: URL, convert to data URI
  if (img instanceof HTMLImageElement && typeof img.src === 'string' && img.src.startsWith('blob:')) {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0);
      const dataUri = canvas.toDataURL('image/png');
      (texture as { image: HTMLImageElement }).image = new Image();
      (texture as { image: HTMLImageElement }).image.src = dataUri;
      texture.needsUpdate = true;
    }
  }
}

/** Fix common issues with skinned meshes from FBX */
function fixSkinnedMeshes(group: THREE.Group): void {
  group.traverse((obj) => {
    if (isSkinnedMesh(obj)) {
      // Ensure skeleton is properly attached
      if (obj.skeleton && obj.skeleton.bones.length > 0) {
        obj.bindMatrix.copy(obj.matrixWorld);
        obj.bindMatrixInverse.copy(obj.bindMatrix).invert();
      }
      // Ensure geometry has skinning attributes
      if (obj.geometry && !obj.geometry.attributes.skinIndex) {
        console.warn('[FBX] SkinnedMesh missing skinIndex/skinWeight attributes');
      }
    }
    // Fix bone hierarchy
    if (isBone(obj)) {
      obj.rotation.order = 'XYZ'; // FBX typically uses XYZ
    }
  });
}

/** Parse any supported mesh file (FBX/GLB/glTF/OBJ) into a three.js group
 *  (no auto-scale/finalize — conversion keeps the file's own transform). */
export async function parseMeshFileGroup(file: File): Promise<THREE.Group> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'fbx') return parseFbxGroup(file);
  if (ext === 'obj') return objLoader.parse(await file.text());
  if (ext === 'glb' || ext === 'gltf') {
    const buffer = await file.arrayBuffer();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      gltfLoader.parse(
        buffer,
        '',
        (res) => resolve({ scene: res.scene }),
        (err) => reject(err)
      );
    });
    return gltf.scene;
  }
  throw new Error(`Unsupported mesh format for conversion: .${ext}`);
}

/** Convert a mesh file (FBX/GLB/glTF/OBJ) to self-contained glTF/GLB
 *  Returns GLB binary (when binary: true) which embeds all textures/buffers,
 *  or glTF JSON with data URIs (when binary: false). */
export async function convertMeshFileToGltfJson(file: File, binary = true): Promise<string | ArrayBuffer> {
  const group = await parseMeshFileGroup(file);
  
  // Ensure all textures are properly embedded before export
  await processTexturesForExport(group);
  
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(group, { 
    binary,
    maxTextureSize: 4096,
    animations: [], // Include animations if present
    trs: true,
    onlyVisible: false
  });
  
  if (binary && result instanceof ArrayBuffer) {
    // Return base64-encoded GLB for storage/transport
    const uint8 = new Uint8Array(result);
    let binaryStr = '';
    for (let i = 0; i < uint8.length; i++) {
      binaryStr += String.fromCharCode(uint8[i]);
    }
    return btoa(binaryStr);
  }
  return typeof result === 'string' ? result : JSON.stringify(result);
}

/** Process all textures in a group to ensure they're embedded as data URIs */
async function processTexturesForExport(group: THREE.Group): Promise<void> {
  const promises: Promise<void>[] = [];
  
  group.traverse((obj) => {
    if (isMesh(obj) && obj.material) {
      const mesh = obj;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((mat: THREE.Material) => {
        const material = mat as ExtendedMaterial;
        const textures = [
          material.map,
          material.normalMap,
          material.roughnessMap,
          material.metalnessMap,
          material.emissiveMap,
          material.aoMap,
          material.envMap,
          material.lightMap,
          material.alphaMap,
          material.displacementMap,
          material.bumpMap,
          material.gradientMap,
          material.specularMap,
          material.sheenColorMap,
          material.sheenRoughnessMap,
          material.anisotropyMap,
          material.clearcoatMap,
          material.clearcoatRoughnessMap,
          material.clearcoatNormalMap,
          material.transmissionMap,
          material.thicknessMap,
          material.iridescenceMap,
          material.iridescenceThicknessMap
        ].filter(Boolean);
        
        textures.forEach((tex) => {
          if (tex && tex.image) {
            promises.push(ensureTextureIsEmbedded(tex));
          }
        });
      });
    }
  });
  
  await Promise.all(promises);
}

/** Ensure a texture's image data is embedded (data URI or canvas) not a blob: URL */
async function ensureTextureIsEmbedded(texture: THREE.Texture): Promise<void> {
  if (!texture.image) return;
  
  const img = texture.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas;
  
  // If already a canvas or data URI, skip
  if (img instanceof HTMLCanvasElement || img instanceof OffscreenCanvas) return;
  if (img instanceof HTMLImageElement && typeof img.src === 'string' && img.src.startsWith('data:')) return;
  
  // If blob: URL or external, convert to data URI via canvas
  if (img instanceof HTMLImageElement && typeof img.src === 'string' && (img.src.startsWith('blob:') || img.src.startsWith('http'))) {
    try {
      // Wait for image to load if not already
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
      }
      
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const dataUri = canvas.toDataURL('image/png');
        (texture as { image: HTMLImageElement }).image = new Image();
        (texture as { image: HTMLImageElement }).image.src = dataUri;
        texture.needsUpdate = true;
      }
    } catch (e) {
      console.warn('[GLTF] Failed to embed texture:', e);
    }
  }
}

/** Back-compat wrapper: FBX -> glTF JSON (same conversion path as GLB/OBJ). */
export async function convertFbxToGltfJson(file: File): Promise<string> {
  const result = await convertMeshFileToGltfJson(file, false);
  return typeof result === 'string' ? result : '';
}

export async function parseAndCacheMeshAsset(
  sourcePath: string,
  file: File
): Promise<{
  ok: boolean;
  boundsText: string;
  meshCount: number;
  triCount: number;
  error?: string;
}> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  try {
    if (ext === 'glb' || ext === 'gltf') {
      const buffer = await file.arrayBuffer();
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        gltfLoader.parse(
          buffer,
          '',
          (res) => resolve({ scene: res.scene }),
          (err) => reject(err)
        );
      });
      const cached = finalizeImportedGroup(gltf.scene);
      meshCache.set(sourcePath, cached);
      return {
        ok: true,
        boundsText: cached.boundsText,
        meshCount: cached.meshCount,
        triCount: cached.triCount,
      };
    }

    if (ext === 'fbx') {
      const fbx = await parseFbxGroup(file);
      const cached = finalizeImportedGroup(fbx);
      meshCache.set(sourcePath, cached);
      return {
        ok: true,
        boundsText: cached.boundsText,
        meshCount: cached.meshCount,
        triCount: cached.triCount,
      };
    }

    if (ext === 'obj') {
      const text = await file.text();
      const parsed = objLoader.parse(text);
      const cached = finalizeImportedGroup(parsed);
      meshCache.set(sourcePath, cached);
      return {
        ok: true,
        boundsText: cached.boundsText,
        meshCount: cached.meshCount,
        triCount: cached.triCount,
      };
    }

    return {
      ok: false,
      boundsText: `${(file.size / 1024).toFixed(1)} KB`,
      meshCount: 0,
      triCount: 0,
      error: 'Unsupported 3D geometry format',
    };
  } catch (err) {
    return {
      ok: false,
      boundsText: `${(file.size / 1024).toFixed(1)} KB (header only)`,
      meshCount: 0,
      triCount: 0,
      error: err instanceof Error ? err.message : 'Mesh parse error',
    };
  }
}

export function registerScannedFallbackMesh(sourcePath: string) {
  if (meshCache.has(sourcePath)) return;
  // High-detail faceted coastal basalt / artifact mesh for built-in TRIG-CLAY replacement targets
  const grp = new THREE.Group();
  const rockMat = new THREE.MeshStandardMaterial({
    color: '#5F6773',
    roughness: 0.82,
    metalness: 0.14,
  });
  const crystalMat = new THREE.MeshStandardMaterial({
    color: '#9ECAFF',
    roughness: 0.35,
    metalness: 0.45,
  });
  const base = new THREE.Mesh(new THREE.IcosahedronGeometry(0.68, 2), rockMat);
  base.scale.set(1.2, 0.88, 1.05);
  base.position.set(0, 0.56, 0);
  grp.add(base);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.32, 1.15, 6), rockMat);
  spire.position.set(0.35, 0.58, 0.18);
  spire.rotation.set(0.12, 0.5, -0.18);
  grp.add(spire);

  const seam = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), crystalMat);
  seam.position.set(-0.22, 0.92, 0.25);
  grp.add(seam);

  meshCache.set(sourcePath, finalizeImportedGroup(grp));
}

export function hasCachedMeshAsset(sourcePath: string): boolean {
  return meshCache.has(sourcePath);
}

export function getCachedMeshGroup(sourcePath: string): THREE.Group | null {
  const entry = meshCache.get(sourcePath);
  if (!entry) return null;
  const clone = entry.group.clone(true);
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry) mesh.geometry = mesh.geometry.clone();
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => m.clone());
      } else if (mesh.material) {
        mesh.material = mesh.material.clone();
      }
    }
  });
  return clone;
}

/** Pre-load GLB/glTF/OBJ/FBX files from URLs into the mesh cache so
 *  buildEntityMeshGroup can use real 3D geometry instead of procedural placeholders. */
export async function preloadMeshAssets(
  urls: string[],
  onProgress?: (loaded: number, total: number) => void
): Promise<void> {
  let loaded = 0;
  const total = urls.length;
  await Promise.all(
    urls.map(async (url) => {
      try {
        const file = new File([await (await fetch(url)).blob()], url.split('/').pop() ?? 'model.glb');
        await parseAndCacheMeshAsset(url, file);
        loaded++;
        onProgress?.(loaded, total);
      } catch (e) {
        console.warn(`[mesh] failed to preload ${url}:`, e);
        loaded++;
        onProgress?.(loaded, total);
      }
    })
  );
}

// =========================================================================
// Bundled Quaternius CC0 GLB Cache (shared geometry/materials, lazy load)
// =========================================================================

const bundledGlbCache = new Map<string, THREE.Group>();
const bundledGlbPending = new Map<string, Promise<void>>();
const bundledGlbFailed = new Set<string>();
const bundledGlbListeners = new Set<() => void>();
let bundledGlbVersion = 0;

export function getBundledGlbVersion(): number {
  return bundledGlbVersion;
}

export function onBundledGlbLoaded(cb: () => void): () => void {
  bundledGlbListeners.add(cb);
  return () => {
    bundledGlbListeners.delete(cb);
  };
}

let notifyTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleGlbNotify() {
  bundledGlbVersion++;
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    bundledGlbListeners.forEach((cb) => {
      try { cb(); } catch { /* ignore listener error */ }
    });
  }, 120);
}

function normalizeGlbKey(relPath: string): string {
  const clean = relPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (clean.startsWith('assets/3d/')) return clean;
  if (clean.includes('/')) {
    const file = clean.split('/').pop() || clean;
    return `assets/3d/${file}`;
  }
  return `assets/3d/${clean}`;
}

export function preloadBundledGlb(relPath: string, targetHeightM?: number): Promise<void> {
  const key = normalizeGlbKey(relPath);
  const cacheKey = `${key}@${targetHeightM ?? 'auto'}`;
  if (bundledGlbCache.has(cacheKey) || bundledGlbFailed.has(cacheKey)) return Promise.resolve();
  const existing = bundledGlbPending.get(cacheKey);
  if (existing) return existing;

  const url = `./${key}`;
  const p = new Promise<void>((resolve) => {
    gltfLoader.load(
      url,
      (gltf) => {
        try {
          const raw = gltf.scene;
          raw.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(raw);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);

          if (targetHeightM && targetHeightM > 0 && size.y > 0.001) {
            const s = targetHeightM / size.y;
            raw.scale.multiplyScalar(s);
          } else {
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            if (maxDim > 30) raw.scale.multiplyScalar(8 / maxDim);
          }
          raw.updateMatrixWorld(true);
          const scaledBox = new THREE.Box3().setFromObject(raw);
          const scaledCenter = new THREE.Vector3();
          scaledBox.getCenter(scaledCenter);
          raw.position.x -= scaledCenter.x;
          raw.position.z -= scaledCenter.z;
          raw.position.y -= scaledBox.min.y;

          const wrapper = new THREE.Group();
          wrapper.add(raw);
          wrapper.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (m.isMesh) {
              m.castShadow = true;
              m.receiveShadow = true;
              m.userData = { ...(m.userData ?? {}), sharedAsset: true };
            }
          });
          bundledGlbCache.set(cacheKey, wrapper);
          scheduleGlbNotify();
        } catch {
          bundledGlbFailed.add(cacheKey);
        } finally {
          bundledGlbPending.delete(cacheKey);
          resolve();
        }
      },
      undefined,
      () => {
        bundledGlbFailed.add(cacheKey);
        bundledGlbPending.delete(cacheKey);
        resolve();
      }
    );
  });
  bundledGlbPending.set(cacheKey, p);
  return p;
}

export function getBundledGlbClone(relPath: string, targetHeightM?: number): THREE.Group | null {
  const key = normalizeGlbKey(relPath);
  const cacheKey = `${key}@${targetHeightM ?? 'auto'}`;
  const tpl = bundledGlbCache.get(cacheKey);
  if (!tpl) {
    void preloadBundledGlb(key, targetHeightM);
    return null;
  }
  const clone = tpl.clone(true);
  clone.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.userData = { ...(m.userData ?? {}), sharedAsset: true };
    }
  });
  return clone;
}


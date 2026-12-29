export interface PbColorEntry {
  colorSpace: string;
  color: [number, number, number];
}

export interface PbRawMaterial {
  name: string;
  color?: PbColorEntry[];
  metalness?: number;
  roughness?: number;
  ior?: number;
  transmission?: number;
  density?: number[];
  category?: string[];
  tags?: string[];
  subsurfaceRadius?: PbColorEntry[];
  reference?: string[];
}

export interface PbNormalizedMaterial {
  name: string;
  hex: string;
  linearRgb: [number, number, number];
  metalness: number;
  roughness: number;
  ior: number;
  transmission: number;
  densityKgM3: number | null;
  category: string;
  tags: string[];
  subsurfaceRadius: [number, number, number] | null;
  reference: string;
}

export interface PhysicallyBasedDatabase {
  source: string;
  license: string;
  materials: PbNormalizedMaterial[];
  lightsources: Array<{ name?: string; [k: string]: unknown }>;
  cameras: Array<{ name?: string; [k: string]: unknown }>;
}

/** Accurate linear-sRGB channel to sRGB gamma-encoded 0..1 */
export function linearToSrgb(c: number): number {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function linearRgbToHex(rgb: [number, number, number]): string {
  const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(linearToSrgb(v) * 255)));
  return (
    '#' +
    [toByte(rgb[0]), toByte(rgb[1]), toByte(rgb[2])]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function normalizePbMaterial(raw: PbRawMaterial): PbNormalizedMaterial {
  const srgbLin =
    raw.color?.find((c) => c.colorSpace === 'srgb-linear')?.color ??
    raw.color?.[0]?.color ??
    [0.5, 0.5, 0.5];
  const lin: [number, number, number] = [
    Number(srgbLin[0] ?? 0.5),
    Number(srgbLin[1] ?? 0.5),
    Number(srgbLin[2] ?? 0.5),
  ];
  const sssEntry = raw.subsurfaceRadius?.find((c) => c.colorSpace === 'srgb-linear')?.color ?? null;
  return {
    name: raw.name,
    hex: linearRgbToHex(lin),
    linearRgb: lin,
    metalness: typeof raw.metalness === 'number' ? raw.metalness : 0,
    roughness: typeof raw.roughness === 'number' ? raw.roughness : 0.5,
    ior: typeof raw.ior === 'number' ? raw.ior : 1.5,
    transmission: typeof raw.transmission === 'number' ? raw.transmission : 0,
    densityKgM3: Array.isArray(raw.density) && typeof raw.density[0] === 'number' ? raw.density[0] : null,
    category: Array.isArray(raw.category) && raw.category[0] ? raw.category[0] : 'Other',
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    subsurfaceRadius: sssEntry ? [sssEntry[0], sssEntry[1], sssEntry[2]] : null,
    reference: Array.isArray(raw.reference) && raw.reference[0] ? raw.reference[0] : 'https://physicallybased.info',
  };
}

let cachedPromise: Promise<PhysicallyBasedDatabase> | null = null;

const FALLBACK_CAMERAS: Array<{ name: string; focalLength: number; sensorSize: [number, number] }> = [
  { name: '16mm Ultra-Wide (FF 35mm)', focalLength: 16, sensorSize: [36, 24] },
  { name: '24mm Wide (FF 35mm)', focalLength: 24, sensorSize: [36, 24] },
  { name: '35mm Documentary (FF 35mm)', focalLength: 35, sensorSize: [36, 24] },
  { name: '50mm Standard (FF 35mm)', focalLength: 50, sensorSize: [36, 24] },
  { name: '85mm Portrait (FF 35mm)', focalLength: 85, sensorSize: [36, 24] },
  { name: '135mm Telephoto (FF 35mm)', focalLength: 135, sensorSize: [36, 24] },
  { name: '200mm Telephoto (FF 35mm)', focalLength: 200, sensorSize: [36, 24] },
];

export function loadPhysicallyBasedDb(): Promise<PhysicallyBasedDatabase> {
  if (!cachedPromise) {
    cachedPromise = fetch('./assets/pbr/physically_based_db.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => {
        const validCameras = Array.isArray(raw?.cameras)
          ? raw.cameras.filter((c: { name?: unknown }) => c && typeof c.name === 'string' && c.name.trim().length > 0)
          : [];
        return {
          source: raw?.source ?? 'https://physicallybased.info',
          license: raw?.license ?? 'CC0-1.0',
          materials: Array.isArray(raw?.materials)
            ? raw.materials.map((m: PbRawMaterial) => normalizePbMaterial(m))
            : [],
          lightsources: Array.isArray(raw?.lightsources) ? raw.lightsources : [],
          cameras: validCameras.length > 0 ? validCameras : FALLBACK_CAMERAS,
        };
      })
      .catch(() => ({
        source: 'https://physicallybased.info',
        license: 'CC0-1.0',
        materials: [],
        lightsources: [],
        cameras: FALLBACK_CAMERAS,
      }));
  }
  return cachedPromise;
}

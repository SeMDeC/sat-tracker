type Vec3Tuple = readonly [number, number, number];

/** True when the straight line from the camera to the point passes through the unit-radius globe first. */
export function hiddenByEarth(camera: Vec3Tuple, p: Vec3Tuple): boolean {
  const dx = p[0] - camera[0];
  const dy = p[1] - camera[1];
  const dz = p[2] - camera[2];
  const a = dx * dx + dy * dy + dz * dz;
  if (a === 0) return false;
  const b = camera[0] * dx + camera[1] * dy + camera[2] * dz;
  const c = camera[0] * camera[0] + camera[1] * camera[1] + camera[2] * camera[2] - 1;
  const disc = b * b - a * c;
  if (disc < 0) return false;
  const root = Math.sqrt(disc);
  const t1 = (-b - root) / a; // first crossing of the sphere
  const t2 = (-b + root) / a;
  // The point is hidden when the line enters the sphere before reaching it (t1 < 1) and the sphere is ahead (t2 > 0).
  return t2 > 0 && t1 < 1;
}

export interface PickInput {
  /** x,y,z per satellite, scene units. */
  positions: Float32Array;
  /** 1 = shown, 0 = filtered out; null means all shown. */
  visible: Uint8Array | null;
  /** Column-major projection * view matrix (three.js `Matrix4.elements`). */
  viewProjection: ArrayLike<number>;
  cameraPosition: Vec3Tuple;
  width: number;
  height: number;
  /** Click position in CSS pixels, from the canvas' top-left. */
  x: number;
  y: number;
  radiusPx: number;
}

/**
 * Index of the visible satellite nearest to the click on screen, within radiusPx; -1 if none.
 * Done on the CPU for every satellite: ~15,000 projections cost well under a millisecond.
 */
export function pickSatellite(input: PickInput): number {
  const { positions, visible, viewProjection: m, cameraPosition, width, height, x, y, radiusPx } = input;
  const n = positions.length / 3;
  let best = -1;
  let bestD2 = radiusPx * radiusPx;

  for (let i = 0; i < n; i++) {
    if (visible && visible[i] === 0) continue;
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
    if (w <= 0) continue; // behind the camera
    const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * 0.5 * width;
    const sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * 0.5 * height;
    const d2 = (sx - x) * (sx - x) + (sy - y) * (sy - y);
    if (d2 >= bestD2) continue;
    if (hiddenByEarth(cameraPosition, [px, py, pz])) continue;
    bestD2 = d2;
    best = i;
  }
  return best;
}

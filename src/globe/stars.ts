import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from 'three';

/** Small deterministic PRNG so the sky looks the same on every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Stars {
  object: Points;
  dispose(): void;
}

/** A static starfield on a large sphere. It lives in the inertial frame, like the satellites. */
export function createStars(count = 7000, radius = 90, seed = 20261202): Stars {
  const rand = mulberry32(seed);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    // Uniform direction on a sphere.
    const z = 2 * rand() - 1;
    const phi = 2 * Math.PI * rand();
    const r = Math.sqrt(1 - z * z);
    positions[i * 3] = radius * r * Math.cos(phi);
    positions[i * 3 + 1] = radius * z;
    positions[i * 3 + 2] = radius * r * Math.sin(phi);

    // Most stars are faint, a few are bright; tint from blue-white to warm.
    const brightness = 0.12 + 0.88 * Math.pow(rand(), 5);
    const warmth = rand();
    colors[i * 3] = brightness * (0.75 + 0.25 * warmth);
    colors[i * 3 + 1] = brightness * (0.85 + 0.05 * warmth);
    colors[i * 3 + 2] = brightness * (1.0 - 0.25 * warmth);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  const material = new PointsMaterial({
    size: 1.7,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  const object = new Points(geometry, material);
  object.frustumCulled = false;
  object.renderOrder = -1;

  return {
    object,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

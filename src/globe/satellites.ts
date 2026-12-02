import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Points, ShaderMaterial } from 'three';
import type { Catalog } from '../data/catalog';
import { GROUPS, type GroupId } from '../data/groups';

/** Point diameter in CSS pixels per category: stations stand out, mega-constellations stay small. */
const SIZE_PX: Record<GroupId, number> = {
  stations: 7,
  visual: 4.5,
  weather: 4,
  'gps-ops': 4,
  starlink: 2.4,
  active: 2.6,
};

const VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uPixelRatio;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio;
  }
`;

const FRAG = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float alpha = smoothstep(0.5, 0.2, d);
    gl_FragColor = vec4(vColor, alpha);
    #include <colorspace_fragment>
  }
`;

export interface SatelliteLayer {
  object: Points;
  /** 1 = drawn, 0 = filtered out; indexed like the catalogue. Shared, not a copy. */
  visible: Uint8Array;
  /** Show only objects whose category is in `enabled`. */
  setVisibleGroups(enabled: ReadonlySet<GroupId>): void;
  /** Tell the GPU the shared positions array changed. */
  markPositionsChanged(): void;
  setPixelRatio(ratio: number): void;
  dispose(): void;
}

/**
 * One draw call for the whole catalogue. `positions` (x,y,z per object, scene
 * units) is shared with the tracker, not copied; objects that SGP4 cannot
 * place sit at the Earth's centre, where the planet hides them.
 */
export function createSatelliteLayer(catalog: Catalog, positions: Float32Array, pixelRatio: number): SatelliteLayer {
  const n = catalog.objects.length;
  const colors = new Float32Array(n * 3);
  const sizes = new Float32Array(n);
  const byGroup = new Map<GroupId, Color>(GROUPS.map((g) => [g.id, new Color(g.color)]));

  catalog.objects.forEach((o, i) => {
    const c = byGroup.get(o.category)!;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    sizes[i] = SIZE_PX[o.category];
  });

  const baseSizes = Float32Array.from(sizes);
  const visible = new Uint8Array(n).fill(1);

  const geometry = new BufferGeometry();
  const position = new BufferAttribute(positions, 3);
  position.setUsage(DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('aColor', new BufferAttribute(colors, 3));
  const sizeAttr = new BufferAttribute(sizes, 1);
  geometry.setAttribute('aSize', sizeAttr);

  const material = new ShaderMaterial({
    uniforms: { uPixelRatio: { value: pixelRatio } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
  });

  const object = new Points(geometry, material);
  // Positions change every frame and the bounding sphere is never computed, so skip culling.
  object.frustumCulled = false;
  object.renderOrder = 2;

  return {
    object,
    visible,
    setVisibleGroups(enabled) {
      visible.set(catalog.visibilityMask(enabled));
      // A zero-size point is not drawn at all.
      for (let i = 0; i < n; i++) sizes[i] = visible[i] ? baseSizes[i] : 0;
      sizeAttr.needsUpdate = true;
    },
    markPositionsChanged() {
      position.needsUpdate = true;
    },
    setPixelRatio(ratio: number) {
      material.uniforms.uPixelRatio.value = ratio;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

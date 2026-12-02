import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Line,
  LineBasicMaterial,
  Points,
  ShaderMaterial,
} from 'three';
import type { SatRec } from 'satellite.js';
import { groundTrackScene, orbitPathScene } from '../orbit/elements';

const POINTS = 240;
/** Longest stretch drawn, so a very slow orbit does not produce a huge line. */
const MAX_SPAN_MS = 3 * 86_400_000;
const GROUND_TRACK_RADIUS = 1.006;
const ACCENT = 0xffd166;

const MARKER_VERT = /* glsl */ `
  uniform float uSize;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize;
  }
`;

/** A thin ring with a small dot, so the chosen satellite stands out from its neighbours. */
const MARKER_FRAG = /* glsl */ `
  uniform vec3 uColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float ring = smoothstep(0.62, 0.7, d) * (1.0 - smoothstep(0.86, 0.94, d));
    float dot = 1.0 - smoothstep(0.1, 0.18, d);
    float a = max(ring, dot);
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }
`;

function lineGeometry(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array((POINTS + 1) * 3), 3));
  return g;
}

/**
 * What the chosen satellite gets drawn with: a marker, its orbit (inertial frame, so it
 * stays put while the Earth turns) and the ground track (Earth-fixed, so it turns with the globe).
 */
export class SelectionOverlay {
  readonly object = new Group();

  private readonly marker: Points;
  private readonly markerPos = new BufferAttribute(new Float32Array(3), 3);
  private readonly orbitLine: Line;
  private readonly trackLine: Line;
  private readonly trackGroup = new Group();
  private rec: SatRec | null = null;
  private spanMs = 0;
  /** Simulated time the current lines start at. */
  private pathStartMs = Number.NaN;

  constructor(pixelRatio: number) {
    const markerGeo = new BufferGeometry();
    markerGeo.setAttribute('position', this.markerPos);
    const markerMat = new ShaderMaterial({
      uniforms: { uSize: { value: 26 * pixelRatio }, uColor: { value: new Color(ACCENT) } },
      vertexShader: MARKER_VERT,
      fragmentShader: MARKER_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.marker = new Points(markerGeo, markerMat);
    this.marker.frustumCulled = false;
    this.marker.renderOrder = 3;

    this.orbitLine = new Line(
      lineGeometry(),
      new LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    this.orbitLine.frustumCulled = false;
    this.orbitLine.renderOrder = 2;

    this.trackLine = new Line(
      lineGeometry(),
      new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false }),
    );
    this.trackLine.frustumCulled = false;
    this.trackLine.renderOrder = 2;
    this.trackGroup.add(this.trackLine);

    this.object.add(this.orbitLine, this.trackGroup, this.marker);
    this.object.visible = false;
  }

  /** Starts drawing this satellite, or stops when `rec` is null. `periodMin` sets how much orbit is drawn. */
  select(rec: SatRec | null, periodMin: number): void {
    this.rec = rec;
    this.object.visible = rec !== null;
    this.pathStartMs = Number.NaN;
    this.spanMs = Math.min(MAX_SPAN_MS, Math.max(60_000, periodMin * 60_000));
  }

  get selected(): boolean {
    return this.rec !== null;
  }

  /**
   * Call every frame. `position` is where the layer draws the satellite now (scene units);
   * `gmst` turns the ground track with the Earth. Rebuilds the lines when time has moved far from where they start.
   */
  update(simMs: number, gmst: number, position: { x: number; y: number; z: number }): void {
    if (!this.rec) return;
    this.markerPos.setXYZ(0, position.x, position.y, position.z);
    this.markerPos.needsUpdate = true;
    this.trackGroup.rotation.y = gmst;

    const stale = Number.isNaN(this.pathStartMs) || simMs < this.pathStartMs || simMs - this.pathStartMs > this.spanMs / 4;
    if (!stale) return;
    this.pathStartMs = simMs;
    this.fill(this.orbitLine, orbitPathScene(this.rec, simMs, this.spanMs, POINTS));
    this.fill(this.trackLine, groundTrackScene(this.rec, simMs, this.spanMs, POINTS, GROUND_TRACK_RADIUS));
  }

  private fill(line: Line, data: Float32Array): void {
    const attr = line.geometry.getAttribute('position') as BufferAttribute;
    (attr.array as Float32Array).set(data);
    attr.needsUpdate = true;
  }

  setPixelRatio(ratio: number): void {
    (this.marker.material as ShaderMaterial).uniforms.uSize.value = 26 * ratio;
  }

  dispose(): void {
    for (const o of [this.marker, this.orbitLine, this.trackLine]) {
      o.geometry.dispose();
      (o.material as ShaderMaterial | LineBasicMaterial).dispose();
    }
  }
}

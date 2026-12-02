import { BufferAttribute, BufferGeometry, Color, Group, Points, ShaderMaterial } from 'three';
import type { Observer } from '../passes/geometry';
import { latLonToScene } from '../orbit/elements';

const VERT = /* glsl */ `
  uniform float uSize;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize;
  }
`;

/** A white-rimmed green dot, so the viewer's own spot is easy to find on the globe. */
const FRAG = /* glsl */ `
  uniform vec3 uColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    vec3 c = mix(uColor, vec3(1.0), smoothstep(0.55, 0.7, d));
    gl_FragColor = vec4(c, 1.0 - smoothstep(0.92, 1.0, d));
    #include <colorspace_fragment>
  }
`;

/** Marks the observer's location. Lives in an Earth-fixed group, so it turns with the globe. */
export class ObserverMarker {
  readonly object = new Group();
  private readonly position = new BufferAttribute(new Float32Array(3), 3);
  private readonly points: Points;

  constructor(pixelRatio: number) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', this.position);
    const material = new ShaderMaterial({
      uniforms: { uSize: { value: 12 * pixelRatio }, uColor: { value: new Color(0x4cf2a0) } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.object.add(this.points);
    this.object.visible = false;
  }

  set(observer: Observer | null): void {
    this.object.visible = observer !== null;
    if (!observer) return;
    const p = latLonToScene(observer.latDeg, observer.lonDeg, 1.004, { x: 0, y: 0, z: 0 });
    this.position.setXYZ(0, p.x, p.y, p.z);
    this.position.needsUpdate = true;
  }

  /** Call every frame with the Greenwich sidereal angle. */
  update(gmst: number): void {
    this.object.rotation.y = gmst;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as ShaderMaterial).dispose();
  }
}

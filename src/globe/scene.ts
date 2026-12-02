import {
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { gstime } from 'satellite.js';
import { sunPosition } from '../astro/sun';
import { eciToSceneAxes } from './coords';
import { createEarth, type Earth } from './earth';
import { createStars, type Stars } from './stars';

const MIN_DISTANCE = 1.25;
const MAX_DISTANCE = 14;
const Y_AXIS = new Vector3(0, 1, 0);

export interface GlobeOptions {
  dayMapUrl: string;
  nightMapUrl: string;
  /** Keep the camera above the same ground point as the Earth turns. Default true. */
  followEarth?: boolean;
}

export interface FrameHooks {
  beforeRender?: (time: Date) => void;
  afterRender?: (time: Date) => void;
}

export class GlobeScene {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly earth: Earth;
  followEarth: boolean;

  private readonly stars: Stars;
  private readonly container: HTMLElement;
  private readonly resizeObserver: ResizeObserver;
  private readonly textures: Texture[];
  private prevGmst: number | undefined;
  private lastTime: Date | undefined;

  private constructor(container: HTMLElement, day: Texture, night: Texture, followEarth: boolean) {
    this.container = container;
    this.followEarth = followEarth;
    this.textures = [day, night];

    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x02030a, 1);
    this.renderer.domElement.classList.add('globe-canvas');
    container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(42, 1, 0.01, 400);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    for (const t of this.textures) {
      t.colorSpace = SRGBColorSpace;
      t.anisotropy = maxAniso;
    }

    this.earth = createEarth(day, night);
    this.stars = createStars();
    this.scene.add(this.stars.object, this.earth.object);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = MIN_DISTANCE;
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.zoomSpeed = 0.8;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  /** Loads the textures, then builds the scene. Rejects if a texture or WebGL is unavailable. */
  static async create(container: HTMLElement, options: GlobeOptions): Promise<GlobeScene> {
    const loader = new TextureLoader();
    const [day, night] = await Promise.all([loader.loadAsync(options.dayMapUrl), loader.loadAsync(options.nightMapUrl)]);
    return new GlobeScene(container, day, night, options.followEarth ?? true);
  }

  /** Distance at which the globe fills about 80% of the window's shorter side. */
  private fitDistance(): number {
    const vHalf = (this.camera.fov / 2) * (Math.PI / 180);
    const hHalf = Math.atan(Math.tan(vHalf) * this.camera.aspect);
    const d = 1 / Math.sin(0.8 * Math.min(vHalf, hHalf));
    return Math.min(MAX_DISTANCE, Math.max(3.4, d));
  }

  /** Puts the camera so the whole globe is in view, looking at the day/night boundary. */
  frameInitialView(date: Date): void {
    const s = eciToSceneAxes(sunPosition(date).eci);
    const dir = new Vector3(s.x, s.y, s.z).applyAxisAngle(Y_AXIS, -1.1);
    dir.y = 0.38;
    this.camera.position.copy(dir.normalize().multiplyScalar(this.fitDistance()));
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.prevGmst = undefined;
  }

  /** Moves the Sun and spins the Earth to the given instant. */
  setTime(date: Date): void {
    this.lastTime = date;
    const s = eciToSceneAxes(sunPosition(date).eci);
    this.earth.sunDirection.set(s.x, s.y, s.z);

    const gmst = gstime(date);
    this.earth.setRotation(gmst);

    if (this.followEarth && this.prevGmst !== undefined) {
      let delta = gmst - this.prevGmst;
      // Wrap to (-π, π] so a 2π roll-over doesn't spin the camera.
      delta = ((((delta + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
      this.camera.position.applyAxisAngle(Y_AXIS, delta);
    }
    this.prevGmst = gmst;
  }

  /**
   * Runs the render loop. `getTime` is asked for the simulated time once per frame;
   * `beforeRender` runs after the Earth and Sun are positioned but before drawing,
   * so anything it moves lands in the same frame.
   */
  start(getTime: () => Date, hooks: FrameHooks = {}): void {
    this.renderer.setAnimationLoop(() => {
      const time = getTime();
      this.setTime(time);
      // Rotate more slowly when zoomed in close.
      const d = this.camera.position.length();
      this.controls.rotateSpeed = Math.min(1, Math.max(0.12, (d - 1) * 0.45));
      this.controls.update();
      hooks.beforeRender?.(time);
      this.renderer.render(this.scene, this.camera);
      hooks.afterRender?.(time);
    });
  }

  /**
   * Turns the camera a fraction of the way around the globe toward a direction (any length,
   * from the globe's centre), keeping its distance. Returns the angle still to go, in radians.
   */
  nudgeToward(dir: Vector3, fraction: number): number {
    const from = this.camera.position.clone();
    const dist = from.length();
    const a = from.clone().normalize();
    const b = dir.clone().normalize();
    const angle = a.angleTo(b);
    if (angle < 1e-4) return 0;
    let axis = new Vector3().crossVectors(a, b);
    // Looking straight away from the target: any axis will do.
    if (axis.lengthSq() < 1e-12) axis = new Vector3(0, 1, 0);
    // At least 0.3° per frame so the last stretch does not crawl.
    const step = Math.min(angle, Math.max(angle * fraction, 0.005));
    this.camera.position.copy(a.applyAxisAngle(axis.normalize(), step).multiplyScalar(dist));
    this.controls.update();
    return angle - step;
  }

  stop(): void {
    this.renderer.setAnimationLoop(null);
  }

  get currentTime(): Date | undefined {
    return this.lastTime;
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose(): void {
    this.stop();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.earth.dispose();
    this.stars.dispose();
    for (const t of this.textures) t.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

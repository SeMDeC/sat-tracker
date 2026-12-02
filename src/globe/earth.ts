import {
  AdditiveBlending,
  BackSide,
  Group,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  Vector3,
} from 'three';

/*
 * Earth is a unit sphere (radius = 1 scene unit = one Earth radius).
 * The mesh is rotated about +Y by the Greenwich sidereal angle; the Sun
 * direction is passed in world space, so the terminator is computed per pixel
 * from the world-space normal and needs no extra rotation maths.
 */

const EARTH_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vViewDir = normalize(cameraPosition - world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const EARTH_FRAG = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform vec3 sunDir;
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    vec3 n = normalize(vWorldNormal);
    vec3 s = normalize(sunDir);
    float ndl = dot(n, s);

    vec3 dayCol = texture2D(dayMap, vUv).rgb;
    vec3 nightCol = texture2D(nightMap, vUv).rgb;

    // Soft twilight band centred a little past the geometric terminator.
    float dayMix = smoothstep(-0.10, 0.16, ndl);
    float shade = 0.10 + 0.90 * pow(clamp(ndl, 0.0, 1.0), 0.55);
    vec3 lit = dayCol * shade;

    // Warm tint where the Sun is low.
    float warm = exp(-pow((ndl - 0.04) / 0.09, 2.0));
    lit += dayCol * vec3(1.0, 0.45, 0.18) * warm * 0.25;

    vec3 night = nightCol * 1.25;
    vec3 col = mix(night, lit, dayMix);

    // Thin blue limb brightening on the sunlit side.
    float rim = pow(1.0 - max(dot(n, normalize(vViewDir)), 0.0), 3.5);
    col += vec3(0.25, 0.5, 1.0) * rim * smoothstep(-0.2, 0.5, ndl) * 0.55;

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const ATMOS_VERT = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  void main() {
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vViewDir = normalize(cameraPosition - world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

// Drawn on the back faces of a larger shell: brightest next to the planet's
// limb, fading to nothing at the shell's own silhouette.
const ATMOS_FRAG = /* glsl */ `
  uniform vec3 sunDir;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  void main() {
    vec3 n = normalize(vWorldNormal);
    // 0.40 = sqrt(1 - 1/1.09^2): the value of k right at the planet's limb for a shell of radius 1.09.
    float k = clamp(-dot(n, normalize(vViewDir)), 0.0, 1.0);
    float glow = pow(k / 0.40, 3.2);
    // The visible shell fragment is on the far side of the limb, so judge sunlight generously.
    float sunSide = dot(n, normalize(sunDir));
    float lit = smoothstep(-0.65, 0.15, sunSide);
    float warm = exp(-pow((sunSide + 0.05) / 0.25, 2.0));
    vec3 col = mix(vec3(0.25, 0.55, 1.0), vec3(1.0, 0.55, 0.28), warm * 0.35);
    float alpha = clamp(glow, 0.0, 1.0) * lit * 0.9;
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
  }
`;

export interface Earth {
  /** Add this to the scene. */
  object: Group;
  /** Unit vector towards the Sun in scene axes; mutate it, the shaders see it. */
  sunDirection: Vector3;
  /** Spin the surface to the given Greenwich sidereal angle (radians). */
  setRotation(gmstRad: number): void;
  dispose(): void;
}

export function createEarth(dayMap: Texture, nightMap: Texture): Earth {
  const sunDirection = new Vector3(1, 0, 0);
  const sunUniform = { value: sunDirection };

  const surfaceGeo = new SphereGeometry(1, 192, 96);
  const surfaceMat = new ShaderMaterial({
    uniforms: { dayMap: { value: dayMap }, nightMap: { value: nightMap }, sunDir: sunUniform },
    vertexShader: EARTH_VERT,
    fragmentShader: EARTH_FRAG,
  });
  const surface = new Mesh(surfaceGeo, surfaceMat);

  const atmosGeo = new SphereGeometry(1.09, 96, 48);
  const atmosMat = new ShaderMaterial({
    uniforms: { sunDir: sunUniform },
    vertexShader: ATMOS_VERT,
    fragmentShader: ATMOS_FRAG,
    side: BackSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const atmosphere = new Mesh(atmosGeo, atmosMat);

  const object = new Group();
  object.add(surface, atmosphere);

  return {
    object,
    sunDirection,
    setRotation(gmstRad: number) {
      surface.rotation.y = gmstRad;
    },
    dispose() {
      surfaceGeo.dispose();
      surfaceMat.dispose();
      atmosGeo.dispose();
      atmosMat.dispose();
    },
  };
}

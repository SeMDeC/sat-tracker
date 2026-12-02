/**
 * Coordinate conventions
 *
 * The 3D scene is drawn in the inertial (ECI/TEME) frame, the same frame SGP4
 * returns, so satellite positions need no per-frame rotation. The Earth mesh
 * is what spins, by the Greenwich sidereal angle.
 *
 * ECI has +Z through the north pole; Three.js is Y-up, so the axes are
 * remapped: scene = (eci.x, eci.z, -eci.y). That keeps the frame right-handed.
 * One scene unit is one Earth equatorial radius.
 */

/** WGS-84 equatorial radius in km; the globe sphere has radius 1 scene unit. */
export const EARTH_RADIUS_KM = 6378.137;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Remaps ECI axes to scene axes without changing units. Safe when out === v. */
export function eciToSceneAxes(v: Vec3, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  const { x, y, z } = v;
  out.x = x;
  out.y = z;
  out.z = -y;
  return out;
}

/** ECI position in km to scene units (Earth radii). */
export function eciKmToScene(v: Vec3, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  eciToSceneAxes(v, out);
  out.x /= EARTH_RADIUS_KM;
  out.y /= EARTH_RADIUS_KM;
  out.z /= EARTH_RADIUS_KM;
  return out;
}

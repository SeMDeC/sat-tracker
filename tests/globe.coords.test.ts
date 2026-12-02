import { describe, it, expect } from 'vitest';
import { Object3D, SphereGeometry, Vector3 } from 'three';
import { eciToGeodetic, gstime, json2satrec, propagate, type OMMJsonObject } from 'satellite.js';
import { EARTH_RADIUS_KM, eciKmToScene, eciToSceneAxes, type Vec3 } from '../src/globe/coords';
import { buildSatrecs, propagateAll } from '../src/orbit/core';
import stations from './fixtures/stations.json';

describe('eciToSceneAxes', () => {
  it('maps north pole to +Y, vernal equinox to +X, ECI +Y to -Z', () => {
    const check = (input: Vec3, expected: Vec3) => {
      const out = eciToSceneAxes(input);
      expect(out.x).toBeCloseTo(expected.x, 12);
      expect(out.y).toBeCloseTo(expected.y, 12);
      expect(out.z).toBeCloseTo(expected.z, 12);
    };
    check({ x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 });
    check({ x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    check({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 });
  });

  it('preserves handedness (x cross y = z still holds in scene axes)', () => {
    const x = eciToSceneAxes({ x: 1, y: 0, z: 0 });
    const y = eciToSceneAxes({ x: 0, y: 1, z: 0 });
    const z = eciToSceneAxes({ x: 0, y: 0, z: 1 });
    const cross = new Vector3(x.x, x.y, x.z).cross(new Vector3(y.x, y.y, y.z));
    expect(cross.distanceTo(new Vector3(z.x, z.y, z.z))).toBeLessThan(1e-12);
  });

  it('works in place', () => {
    const v = { x: 1, y: 2, z: 3 };
    eciToSceneAxes(v, v);
    expect(v).toEqual({ x: 1, y: 3, z: -2 });
  });
});

describe('eciKmToScene', () => {
  it('scales by the Earth radius', () => {
    const p = eciKmToScene({ x: EARTH_RADIUS_KM, y: 0, z: 0 });
    expect(p.x).toBeCloseTo(1, 12);
    const iss = eciKmToScene({ x: 0, y: 0, z: EARTH_RADIUS_KM + 420 });
    expect(iss.y).toBeCloseTo(1.0659, 3);
  });
});

describe('Earth texture and rotation conventions', () => {
  it('SphereGeometry puts the texture centre (longitude 0) on +X', () => {
    const geo = new SphereGeometry(1, 64, 32);
    const uv = geo.getAttribute('uv');
    const pos = geo.getAttribute('position');
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < uv.count; i++) {
      const d = Math.hypot(uv.getX(i) - 0.5, uv.getY(i) - 0.5);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    expect(bestDist).toBeLessThan(1e-9);
    expect(pos.getX(best)).toBeCloseTo(1, 9);
    expect(pos.getY(best)).toBeCloseTo(0, 9);
    expect(pos.getZ(best)).toBeCloseTo(0, 9);
  });

  it('rotation.y = GMST carries Greenwich to where the Greenwich meridian is in ECI', () => {
    for (const iso of ['2026-12-02T13:00:00Z', '2026-06-21T03:17:00Z', '2026-03-20T22:45:00Z']) {
      const gmst = gstime(new Date(iso));
      const earth = new Object3D();
      earth.rotation.y = gmst;
      earth.updateMatrixWorld(true);
      const greenwich = new Vector3(1, 0, 0).applyMatrix4(earth.matrixWorld); // lon 0, lat 0 on the mesh
      const expected = eciToSceneAxes({ x: Math.cos(gmst), y: Math.sin(gmst), z: 0 });
      expect(greenwich.distanceTo(new Vector3(expected.x, expected.y, expected.z)), iso).toBeLessThan(1e-12);
    }
  });

  it('a satellite drawn in the scene sits over the texture longitude/latitude that SGP4 geodetic reports', () => {
    const omms = stations as unknown as OMMJsonObject[];
    const set = buildSatrecs(omms);
    const epoch = Date.parse(omms[0].EPOCH + 'Z');
    for (const hours of [0.5, 3, 9, 13.3, 20]) {
      const t = epoch + hours * 3_600_000;
      const gmst = gstime(new Date(t));
      const sample = propagateAll(set, t);
      omms.forEach((omm, i) => {
        // Reference: satellite.js's own ECI -> geodetic using the exact (unscaled) ECI position.
        const ref = propagate(json2satrec(omm), new Date(t))!;
        const geo = eciToGeodetic(ref.position, gmst);

        // Our chain: scene position -> undo the Earth mesh spin -> read longitude off the sphere's UV layout.
        const p = new Vector3(sample.positions[i * 3], sample.positions[i * 3 + 1], sample.positions[i * 3 + 2]);
        p.applyAxisAngle(new Vector3(0, 1, 0), -gmst);
        // SphereGeometry: x = -cos(phi) sin(theta), z = sin(phi) sin(theta); texture u = phi / 2pi, lon = 360u - 180.
        const phi = Math.atan2(p.z, -p.x);
        let lon = phi - Math.PI;
        lon = Math.atan2(Math.sin(lon), Math.cos(lon)); // wrap to -pi..pi
        const geocentricLat = Math.asin(p.y / p.length());

        expect(Math.abs(lon - geo.longitude), `${omm.OBJECT_NAME} lon @${hours}h`).toBeLessThan(2e-4);
        // Geodetic latitude differs from geocentric by up to ~0.19 degrees.
        expect(Math.abs(geocentricLat - geo.latitude) * (180 / Math.PI), `${omm.OBJECT_NAME} lat`).toBeLessThan(0.25);
      });
    }
  });

  it('90° east of Greenwich (lon +90) lands on ECI direction gmst+90°', () => {
    // On the sphere mesh, longitude +90° is at u = 0.75, i.e. phi = 1.5π:
    // position = (-cos(phi), 0, sin(phi)) = (0, 0, -1) before rotation.
    const gmst = gstime(new Date('2026-12-02T13:00:00Z'));
    const earth = new Object3D();
    earth.rotation.y = gmst;
    earth.updateMatrixWorld(true);
    const east90 = new Vector3(0, 0, -1).applyMatrix4(earth.matrixWorld);
    const expected = eciToSceneAxes({ x: Math.cos(gmst + Math.PI / 2), y: Math.sin(gmst + Math.PI / 2), z: 0 });
    expect(east90.distanceTo(new Vector3(expected.x, expected.y, expected.z))).toBeLessThan(1e-12);
  });
});

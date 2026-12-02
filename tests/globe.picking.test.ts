import { describe, it, expect } from 'vitest';
import { PerspectiveCamera } from 'three';
import { pickSatellite, hiddenByEarth } from '../src/globe/picking';

function camera(x: number, y: number, z: number): PerspectiveCamera {
  const cam = new PerspectiveCamera(42, 1, 0.01, 400);
  cam.position.set(x, y, z);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

/** Screen position of a world point, for building click coordinates in the tests. */
function toScreen(cam: PerspectiveCamera, p: [number, number, number], w: number, h: number): [number, number] {
  const v = cam.position.clone().set(...p).project(cam);
  return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
}

function pick(cam: PerspectiveCamera, positions: number[], x: number, y: number, opts: { radius?: number; visible?: number[] } = {}) {
  const view = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse);
  return pickSatellite({
    positions: new Float32Array(positions),
    visible: opts.visible ? new Uint8Array(opts.visible) : null,
    viewProjection: view.elements,
    cameraPosition: [cam.position.x, cam.position.y, cam.position.z],
    width: 800,
    height: 800,
    x,
    y,
    radiusPx: opts.radius ?? 14,
  });
}

describe('hiddenByEarth', () => {
  const cam: [number, number, number] = [0, 0, 5];
  it('hides points behind the globe and keeps points in front of it', () => {
    expect(hiddenByEarth(cam, [0, 0, -1.2])).toBe(true);
    expect(hiddenByEarth(cam, [0, 0, 1.2])).toBe(false);
  });
  it('keeps points that are behind the Earth but off to the side of its disc', () => {
    expect(hiddenByEarth(cam, [3, 0, -1.2])).toBe(false);
    expect(hiddenByEarth(cam, [0, 1.3, -1.2])).toBe(false);
  });
  it('hides points at the centre (objects SGP4 could not place)', () => {
    expect(hiddenByEarth(cam, [0, 0, 0])).toBe(true);
  });
});

describe('pickSatellite', () => {
  const cam = camera(0, 0, 5);
  const sats = [1.2, 0, 0.5, /* 0 */ 0, 1.3, 0.5, /* 1 */ 0, 0, -1.3 /* 2: behind Earth */];

  it('picks the satellite under the cursor', () => {
    const [x, y] = toScreen(cam, [1.2, 0, 0.5], 800, 800);
    expect(pick(cam, sats, x + 3, y - 2)).toBe(0);
    const [x1, y1] = toScreen(cam, [0, 1.3, 0.5], 800, 800);
    expect(pick(cam, sats, x1, y1)).toBe(1);
  });

  it('returns -1 when nothing is within the radius', () => {
    const [x, y] = toScreen(cam, [1.2, 0, 0.5], 800, 800);
    expect(pick(cam, sats, x + 60, y)).toBe(-1);
  });

  it('ignores satellites hidden behind the Earth', () => {
    const [x, y] = toScreen(cam, [0, 0, -1.3], 800, 800);
    expect(pick(cam, sats, x, y)).toBe(-1);
  });

  it('ignores satellites filtered out', () => {
    const [x, y] = toScreen(cam, [1.2, 0, 0.5], 800, 800);
    expect(pick(cam, sats, x, y, { visible: [0, 1, 1] })).toBe(-1);
  });

  it('takes the nearest on screen when several are in range', () => {
    const near = [1.2, 0, 0.5, 1.25, 0, 0.5];
    const [x, y] = toScreen(cam, [1.25, 0, 0.5], 800, 800);
    expect(pick(cam, near, x + 1, y, { radius: 40 })).toBe(1);
  });

  it('ignores points behind the camera', () => {
    const [x, y] = toScreen(cam, [0, 0, 1.2], 800, 800);
    expect(pick(cam, [0, 0, 9], x, y)).toBe(-1);
  });
});

/** The city the houses stand in: streets with lane marks and crossings, sidewalks and lawns, trees, street lamps,
 * parked and moving cars, a bus that drives the user flow, and a skyline far away.
 *
 * None of it is a file: nothing here can be picked, and it all hides in hologram mode. It only gives the houses a
 * real town to stand in, laid out on the same grid as the houses (one house per block). */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Rect { x0: number; x1: number; z0: number; z1: number }

export interface CityPlan {
  /** Blocks across and back. Block (c, r) has its centre at (c * dx, r * dz). */
  cols: number;
  rows: number;
  dx: number;
  dz: number;
  /** Blocks with a house on them, as `c,r`. The others become small parks. */
  built: Set<string>;
  /** Outer edges of the town, the database plaza and the services row included. */
  xLo: number;
  xHi: number;
  zLo: number;
  zHi: number;
  /** Ground that must stay free: houses, the paths to their doors, pads of the database and services. */
  clear: Rect[];
  /** x of each step of the user flow, in order. The bus stops in front of each, on the street before row 0. */
  stops: number[];
}

export const ROAD = 2.8;
/** Height of the sidewalks and lawns: the houses stand on this. */
export const CURB = 0.18;
const WALK = 1.0;
const EXT = 70;
const LANE = 0.7;
/** Cars are drawn a little smaller than life next to the houses, so they do not crowd the streets. */
const CAR = 0.78;

const ASPHALT = '#2b2f39';
const CONCRETE = '#8d93a1';
const GRASS = '#3f6a48';
const PAINT = '#e9e4cc';
const CAR_COLORS = ['#d9dee8', '#2a2f3a', '#b3262e', '#2f5fb3', '#e0b23a', '#6b7486', '#f4f4f4', '#3d7a5a', '#8c2f63', '#1d4d6e'];

/** A small random generator with a seed, so the same project always gets the same trees and cars. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const inRect = (x: number, z: number, r: Rect, pad = 0): boolean => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft round spot of light, for the pools under street lamps. */
const poolTex = (): THREE.CanvasTexture => canvasTex(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
});

/** A beam that fades away from the car, for headlights on the road. */
const beamTex = (): THREE.CanvasTexture => canvasTex(64, 32, (g) => {
  const r = g.createLinearGradient(0, 0, 64, 0);
  r.addColorStop(0, 'rgba(255,255,255,0.9)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.beginPath();
  g.moveTo(0, 12);
  g.lineTo(64, 0);
  g.lineTo(64, 32);
  g.lineTo(0, 20);
  g.closePath();
  g.fill();
});

/** Far-away towers at night: dark walls, a few windows lit. */
const nightTex = (seed: number): THREE.CanvasTexture => {
  const rand = rng(seed);
  const t = canvasTex(64, 64, (g) => {
    g.fillStyle = '#151a30';
    g.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) {
      const lit = rand() < 0.28;
      g.fillStyle = lit ? (rand() < 0.7 ? '#ffd79a' : '#bfe4ff') : '#20273f';
      g.fillRect(x * 16 + 4, y * 8 + 2, 9, 4);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};

interface Mover {
  index: number;
  z: number;
  dir: 1 | -1;
  speed: number;
  offset: number;
}

interface BusStop { x: number; dwell: number }

export class City {
  /** Everything of the city. Hidden in hologram mode. */
  readonly group = new THREE.Group();
  /** The bus and its route. Stays on in hologram mode, because it shows the user flow. */
  readonly flow = new THREE.Group();
  private sky: THREE.Mesh;
  private cars: THREE.InstancedMesh[] = [];
  private movers: Mover[] = [];
  private span: [number, number];
  private bus: THREE.Group | null = null;
  private busLane = 0;
  private busPath: { x0: number; stops: BusStop[]; x1: number; total: number } | null = null;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private p = new THREE.Vector3();

  constructor(private plan: CityPlan) {
    const { cols, rows, dx, dz, xLo, xHi, zLo, zHi } = plan;
    const rand = rng(cols * 7919 + rows * 104729 + plan.built.size * 31 + plan.stops.length);
    const vx = Array.from({ length: cols + 1 }, (_, c) => c * dx - dx / 2);
    const hz = Array.from({ length: rows + 1 }, (_, r) => r * dz - dz / 2);
    this.span = [xLo - EXT, xHi + EXT];

    this.sky = this.makeSky();
    this.group.add(this.sky);

    // the land around the town
    const land = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshStandardMaterial({ color: '#1a2030', roughness: 1 }));
    land.rotation.x = -Math.PI / 2;
    land.position.set((xLo + xHi) / 2, -0.01, (zLo + zHi) / 2);
    land.receiveShadow = true;
    this.group.add(land);

    // ------------------------------------------------------------------ streets
    const asphalt = new THREE.MeshStandardMaterial({ color: ASPHALT, roughness: 0.92 });
    const road = (x: number, z: number, w: number, d: number, y: number): void => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), asphalt);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, y, z);
      m.receiveShadow = true;
      this.group.add(m);
    };
    for (const z of hz) road((this.span[0] + this.span[1]) / 2, z, this.span[1] - this.span[0], ROAD, 0.01);
    for (const x of vx) road(x, (hz[0]! + hz[rows]!) / 2, ROAD, hz[rows]! - hz[0]! + ROAD, 0.012);

    // lane marks: a dashed middle line, broken at every crossing
    const nearCross = (x: number, lines: number[], gap: number): boolean => lines.some((l) => Math.abs(x - l) < gap);
    const dashes: THREE.Matrix4[] = [];
    for (const z of hz) for (let x = this.span[0]; x < this.span[1]; x += 1.4) {
      if (!nearCross(x, vx, ROAD / 2 + 1.1)) dashes.push(new THREE.Matrix4().makeTranslation(x, 0.02, z));
    }
    for (const x of vx) for (let z = hz[0]! + ROAD; z < hz[rows]! - ROAD / 2; z += 1.4) {
      if (!nearCross(z, hz, ROAD / 2 + 1.1)) dashes.push(new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(x, 0.022, z));
    }
    const dashGeo = new THREE.PlaneGeometry(0.6, 0.07).rotateX(-Math.PI / 2);
    this.add(this.instanced(dashGeo, new THREE.MeshStandardMaterial({ color: PAINT, roughness: 0.8 }), dashes), false, true);

    // zebra crossings on every side of every crossing
    const zebra: THREE.Matrix4[] = [];
    const across = (cx: number, cz: number, alongX: boolean): void => {
      for (let k = 0; k < 6; k++) {
        const o = -ROAD / 2 + 0.25 + k * ((ROAD - 0.5) / 5);
        zebra.push(alongX ? new THREE.Matrix4().makeTranslation(cx, 0.024, cz + o) : new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(cx + o, 0.024, cz));
      }
    };
    hz.forEach((z, r) => vx.forEach((x) => {
      across(x - ROAD / 2 - 0.55, z, true);
      across(x + ROAD / 2 + 0.55, z, true);
      if (r > 0) across(x, z - ROAD / 2 - 0.55, false);
      if (r < rows) across(x, z + ROAD / 2 + 0.55, false);
    }));
    const zebraGeo = new THREE.PlaneGeometry(0.75, 0.2).rotateX(-Math.PI / 2);
    this.add(this.instanced(zebraGeo, new THREE.MeshStandardMaterial({ color: PAINT, roughness: 0.8 }), zebra), false, true);

    // ------------------------------------------------------------------ blocks: a sidewalk slab with a lawn on it
    type Block = Rect & { park: boolean };
    const blocks: Block[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        blocks.push({ x0: vx[c]! + ROAD / 2, x1: vx[c + 1]! - ROAD / 2, z0: hz[r]! + ROAD / 2, z1: hz[r + 1]! - ROAD / 2, park: !plan.built.has(`${c},${r}`) });
      }
      blocks.push({ x0: xLo, x1: vx[0]! - ROAD / 2, z0: hz[r]! + ROAD / 2, z1: hz[r + 1]! - ROAD / 2, park: true });
      blocks.push({ x0: vx[cols]! + ROAD / 2, x1: xHi, z0: hz[r]! + ROAD / 2, z1: hz[r + 1]! - ROAD / 2, park: true });
    }
    blocks.push({ x0: xLo, x1: xHi, z0: zLo, z1: hz[0]! - ROAD / 2, park: false });
    blocks.push({ x0: xLo, x1: xHi, z0: hz[rows]! + ROAD / 2, z1: zHi, park: false });
    const slabs: THREE.Matrix4[] = [];
    const lawns: THREE.Matrix4[] = [];
    const lawnTint: THREE.Color[] = [];
    for (const b of blocks) {
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      if (w <= 0.2 || d <= 0.2) continue;
      slabs.push(new THREE.Matrix4().compose(new THREE.Vector3((b.x0 + b.x1) / 2, CURB / 2, (b.z0 + b.z1) / 2), this.q.identity(), new THREE.Vector3(w, CURB, d)));
      if (w > WALK * 2 + 0.4 && d > WALK * 2 + 0.4) {
        lawns.push(new THREE.Matrix4().compose(new THREE.Vector3((b.x0 + b.x1) / 2, CURB + 0.003, (b.z0 + b.z1) / 2), this.q.identity(), new THREE.Vector3(w - WALK * 2, 1, d - WALK * 2)));
        lawnTint.push(new THREE.Color(GRASS).offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.04));
      }
    }
    this.add(this.instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: CONCRETE, roughness: 0.95 }), slabs), false, true);
    this.add(this.instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }), lawns, lawnTint), false, true);

    // ------------------------------------------------------------------ bus stops in front of each step of the flow
    const stopZ = hz[1] !== undefined ? hz[1] - ROAD / 2 - 0.5 : 0;
    const clear = [...plan.clear];
    if (plan.stops.length >= 2 && hz[1] !== undefined) {
      for (const x of plan.stops) {
        this.group.add(this.shelter(x, stopZ));
        clear.push({ x0: x - 1.2, x1: x + 1.2, z0: stopZ - 0.6, z1: stopZ + 0.8 });
      }
    }
    const free = (x: number, z: number, pad: number): boolean => !clear.some((r) => inRect(x, z, r, pad));

    // ------------------------------------------------------------------ trees and lamps
    const trees: { x: number; z: number; s: number }[] = [];
    const lamps: { x: number; z: number; ry: number }[] = [];
    const farFromTrees = (x: number, z: number, d: number): boolean => trees.every((t) => (t.x - x) ** 2 + (t.z - z) ** 2 > d * d);
    // along the long streets: lamp, tree, lamp, tree...
    hz.forEach((z) => {
      let j = 0;
      for (let x = xLo + 1.6; x < xHi - 0.8; x += 3.125, j++) {
        if (nearCross(x, vx, ROAD / 2 + 1.4)) continue;
        for (const side of [-1, 1] as const) {
          const zz = z + side * (ROAD / 2 + 0.42);
          if (zz < zLo + 0.3 || zz > zHi - 0.3 || !free(x, zz, 0.45)) continue;
          if (j % 2 === 0) {
            if ((j / 2 + (side > 0 ? 1 : 0)) % 2 === 0) lamps.push({ x, z: zz, ry: side > 0 ? Math.PI / 2 : -Math.PI / 2 });
          } else trees.push({ x, z: z + side * (ROAD / 2 + 0.55), s: 0.58 + rand() * 0.2 });
        }
      }
    });
    // along the cross streets: a lamp in the middle of each block, trees beside it
    for (let r = 0; r < rows; r++) {
      const mid = (hz[r]! + hz[r + 1]!) / 2;
      vx.forEach((x, c) => {
        for (const side of [-1, 1] as const) {
          const xx = x + side * (ROAD / 2 + 0.42);
          if ((c + r + (side > 0 ? 1 : 0)) % 2 === 0 && free(xx, mid, 0.4)) lamps.push({ x: xx, z: mid, ry: side > 0 ? Math.PI : 0 });
          for (const o of [-2.2, 2.2]) if (free(xx, mid + o, 0.5)) trees.push({ x: x + side * (ROAD / 2 + 0.55), z: mid + o, s: 0.55 + rand() * 0.2 });
        }
      });
    }
    // on the lawns: a few trees beside each house, many in a park
    for (const b of blocks) {
      const x0 = b.x0 + WALK + 0.5, x1 = b.x1 - WALK - 0.5, z0 = b.z0 + WALK + 0.5, z1 = b.z1 - WALK - 0.5;
      if (x1 <= x0 || z1 <= z0) continue;
      const want = Math.round(((x1 - x0) * (z1 - z0)) / (b.park ? 7 : 22));
      for (let k = 0, got = 0; k < want * 8 && got < want; k++) {
        const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
        if (!free(x, z, 0.7) || !farFromTrees(x, z, 1.25)) continue;
        trees.push({ x, z, s: 0.6 + rand() * 0.4 });
        got++;
      }
    }
    this.addTrees(trees, rand);
    this.addLamps(lamps);

    // ------------------------------------------------------------------ cars: parked on the cross streets, driving on the long ones
    const carAt: { x: number; z: number; ry: number; color: THREE.Color }[] = [];
    const paint = (): THREE.Color => new THREE.Color(CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]!);
    for (let r = 0; r < rows; r++) for (const x of vx) for (const side of [-1, 1] as const) {
      for (let z = hz[r]! + ROAD / 2 + 1.2; z < hz[r + 1]! - ROAD / 2 - 1.0; z += 1.25) {
        if (rand() < 0.55) carAt.push({ x: x + side * (ROAD / 2 - 0.3), z, ry: side > 0 ? -Math.PI / 2 : Math.PI / 2, color: paint() });
      }
    }
    const parked = carAt.length;
    const len = this.span[1] - this.span[0];
    hz.forEach((z, k) => {
      for (const dir of [1, -1] as const) {
        // the lane the bus drives in is left to the bus
        if (k === 1 && dir === 1 && plan.stops.length >= 2) continue;
        const n = Math.max(2, Math.round(len / 26));
        const speed = 2.6 + rand() * 1.8;
        for (let i = 0; i < n; i++) {
          this.movers.push({ index: carAt.length, z: z - dir * LANE, dir, speed, offset: (i / n) * len + rand() * 4 });
          carAt.push({ x: 0, z: 0, ry: 0, color: paint() });
        }
      }
    });
    this.makeCars(carAt, parked);

    // ------------------------------------------------------------------ the bus that drives the user flow
    if (plan.stops.length >= 2 && hz[1] !== undefined) this.makeBus(hz[1] - LANE);

    this.makeSkyline(rand, hz);
  }

  // -------------------------------------------------------------------------------------------- parts

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, at: THREE.Matrix4[], colors?: THREE.Color[]): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, at.length));
    at.forEach((m, i) => im.setMatrixAt(i, m));
    if (colors) colors.forEach((c, i) => im.setColorAt(i, c));
    im.count = at.length;
    im.instanceMatrix.needsUpdate = true;
    return im;
  }

  private add(o: THREE.Object3D, cast: boolean, receive: boolean): void {
    o.castShadow = cast;
    o.receiveShadow = receive;
    this.group.add(o);
  }

  private makeSky(): THREE.Mesh {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color('#060a1c') },
        mid: { value: new THREE.Color('#18204f') },
        horizon: { value: new THREE.Color(SKY_HORIZON) },
        glow: { value: new THREE.Color('#8a5a7a') },
      },
      vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 glow; varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 c = mix(horizon, mid, smoothstep(0.0, 0.22, h));
          c = mix(c, top, smoothstep(0.22, 0.75, h));
          // a warm band low in the sky where the sun went down
          float sun = pow(max(0.0, dot(normalize(vec3(vDir.x, 0.0, vDir.z)), normalize(vec3(-0.5, 0.0, -0.85)))), 3.0);
          c = mix(c, glow, sun * (1.0 - smoothstep(0.0, 0.2, abs(h))) * 0.55);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(360, 32, 16), mat);
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    return sky;
  }

  private shelter(x: number, z: number): THREE.Group {
    const g = new THREE.Group();
    g.position.set(x, CURB, z);
    const glass = new THREE.MeshStandardMaterial({ color: '#bfe6ff', roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.45 });
    const steel = new THREE.MeshStandardMaterial({ color: '#c9ced9', roughness: 0.5, metalness: 0.5 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.75, 0.04), glass);
    back.position.set(0, 0.45, -0.32);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.05, 0.8), steel);
    roof.position.set(0, 0.86, -0.05);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 0.22), steel);
    bench.position.set(0, 0.24, -0.18);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.3), new THREE.MeshBasicMaterial({ color: '#19e6ff' }));
    sign.position.set(0.95, 1.0, 0.2);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.0, 6), steel);
    pole.position.set(0.95, 0.5, 0.2);
    for (const m of [back, roof, bench, pole]) m.castShadow = true;
    g.add(back, roof, bench, sign, pole);
    return g;
  }

  private addTrees(trees: { x: number; z: number; s: number }[], rand: () => number): void {
    const trunk = new THREE.CylinderGeometry(0.06, 0.09, 0.7, 6).translate(0, 0.35, 0);
    const crown = mergeGeometries([
      new THREE.IcosahedronGeometry(0.55, 0).translate(0, 1.0, 0),
      new THREE.IcosahedronGeometry(0.42, 0).translate(0.12, 1.42, -0.05),
    ])!;
    const at = trees.map((t) => new THREE.Matrix4().compose(new THREE.Vector3(t.x, CURB, t.z), this.q.setFromAxisAngle(this.up, rand() * 6.28), new THREE.Vector3(t.s, t.s * (0.9 + rand() * 0.3), t.s)));
    const greens = trees.map(() => new THREE.Color().setHSL(0.27 + rand() * 0.08, 0.38 + rand() * 0.15, 0.22 + rand() * 0.1));
    this.add(this.instanced(trunk, new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 1 }), at), true, false);
    this.add(this.instanced(crown, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true }), at, greens), true, true);
  }

  private addLamps(lamps: { x: number; z: number; ry: number }[]): void {
    // the arm points along -x before turning, so ry turns it toward the road
    const pole = mergeGeometries([
      new THREE.CylinderGeometry(0.03, 0.045, 1.8, 6).translate(0, 0.9, 0),
      new THREE.BoxGeometry(0.55, 0.035, 0.035).translate(-0.26, 1.78, 0),
    ])!;
    const bulb = new THREE.BoxGeometry(0.2, 0.06, 0.13).translate(-0.5, 1.74, 0);
    const pool = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2).translate(-0.6, 0, 0);
    const at = (y: number): THREE.Matrix4[] => lamps.map((l) => new THREE.Matrix4().makeRotationY(l.ry).setPosition(l.x, y, l.z));
    this.add(this.instanced(pole, new THREE.MeshStandardMaterial({ color: '#3a4152', roughness: 0.6, metalness: 0.4 }), at(CURB)), true, false);
    this.add(this.instanced(bulb, new THREE.MeshBasicMaterial({ color: '#ffe2a8' }), at(CURB)), false, false);
    const glow = new THREE.MeshBasicMaterial({ color: '#ffb766', map: poolTex(), transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending });
    this.add(this.instanced(pool, glow, at(0.03)), false, false);
  }

  /** One instanced mesh per car part, all sharing each car's matrix. The first `parked` cars stand still with lights off. */
  private makeCars(cars: { x: number; z: number; ry: number; color: THREE.Color }[], parked: number): void {
    const wheel = (x: number, z: number): THREE.BufferGeometry => new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10).rotateX(Math.PI / 2).translate(x, 0.12, z);
    const parts: [THREE.BufferGeometry, THREE.Material, (i: number) => THREE.Color | null][] = [
      [new THREE.BoxGeometry(1.3, 0.3, 0.6).translate(0, 0.27, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.4 }), (i) => cars[i]!.color],
      [new THREE.BoxGeometry(0.72, 0.24, 0.54).translate(-0.08, 0.53, 0), new THREE.MeshStandardMaterial({ color: '#1a2234', roughness: 0.15, metalness: 0.6 }), () => null],
      [mergeGeometries([wheel(0.42, 0.27), wheel(0.42, -0.27), wheel(-0.42, 0.27), wheel(-0.42, -0.27)])!, new THREE.MeshStandardMaterial({ color: '#141519', roughness: 0.9 }), () => null],
      [new THREE.BoxGeometry(0.03, 0.07, 0.5).translate(0.655, 0.32, 0), new THREE.MeshBasicMaterial({ color: '#ffffff' }), (i) => new THREE.Color(i < parked ? '#5a5f6a' : '#fff6dc')],
      [new THREE.BoxGeometry(0.03, 0.07, 0.5).translate(-0.655, 0.32, 0), new THREE.MeshBasicMaterial({ color: '#ffffff' }), (i) => new THREE.Color(i < parked ? '#4a1a1e' : '#ff3040')],
      [new THREE.PlaneGeometry(2.4, 1.0).rotateX(-Math.PI / 2).translate(1.85, 0.03, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', map: beamTex(), transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }), (i) => new THREE.Color(i < parked ? '#000000' : '#ffe6b0')],
    ];
    parts.forEach(([geo, mat, color], k) => {
      const at = cars.map((c) => new THREE.Matrix4().makeRotationY(c.ry).setPosition(c.x, 0.01, c.z));
      geo.scale(CAR, CAR, CAR);
      const colors = cars.map((_, i) => color(i)).filter((c): c is THREE.Color => c !== null);
      const im = this.instanced(geo, mat, at, colors.length ? colors : undefined);
      // the moving cars change place every frame
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      this.add(im, k < 3, false);
      this.cars.push(im);
    });
  }

  private makeBus(lane: number): void {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.62, 0.68), new THREE.MeshStandardMaterial({ color: '#ffc93c', roughness: 0.4, metalness: 0.2 }));
    body.position.y = 0.45;
    const band = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.22, 0.7), new THREE.MeshStandardMaterial({ color: '#1d2a44', emissive: '#ffd27a', emissiveIntensity: 0.55, roughness: 0.2 }));
    band.position.set(-0.08, 0.56, 0);
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.32, 0.6), new THREE.MeshStandardMaterial({ color: '#1d2a44', roughness: 0.1, metalness: 0.5 }));
    shield.position.set(1.1, 0.55, 0);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.5), new THREE.MeshBasicMaterial({ color: '#19e6ff' }));
    sign.position.set(1.12, 0.78, 0);
    const lights = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.56), new THREE.MeshBasicMaterial({ color: '#fff6dc' }));
    lights.position.set(1.11, 0.25, 0);
    const wheels = new THREE.Mesh(
      mergeGeometries([-0.7, 0.7].flatMap((x) => [0.3, -0.3].map((z) => new THREE.CylinderGeometry(0.15, 0.15, 0.1, 10).rotateX(Math.PI / 2).translate(x, 0.15, z))))!,
      new THREE.MeshStandardMaterial({ color: '#141519', roughness: 0.9 }),
    );
    for (const m of [body, band, shield, wheels]) m.castShadow = true;
    g.add(body, band, shield, sign, lights, wheels);
    this.bus = g;
    this.busLane = lane;
    this.flow.add(g);

    // the route: a lit line in the bus lane from the first stop to the last
    const xs = this.plan.stops;
    const route = new THREE.Mesh(
      new THREE.PlaneGeometry(xs[xs.length - 1]! - xs[0]!, 0.14).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#19e6ff', transparent: true, opacity: 0.75, depthWrite: false }),
    );
    route.position.set((xs[0]! + xs[xs.length - 1]!) / 2, 0.03, lane);
    this.flow.add(route);
    // a ring on the road at each stop
    for (const x of xs) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.44, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#19e6ff', transparent: true, opacity: 0.9, depthWrite: false }));
      ring.position.set(x, 0.032, lane);
      this.flow.add(ring);
    }

    const x0 = this.plan.xLo - EXT * 0.6, x1 = this.plan.xHi + EXT * 0.6;
    const stops = xs.map((x) => ({ x, dwell: 1.1 }));
    const total = (x1 - x0) / BUS_SPEED + stops.length * 1.1;
    this.busPath = { x0, stops, x1, total };
  }

  private makeSkyline(rand: () => number, hz: number[]): void {
    const { xLo, xHi, zLo, zHi } = this.plan;
    const cx = (xLo + xHi) / 2, cz = (zLo + zHi) / 2;
    const r0 = Math.hypot(xHi - xLo, zHi - zLo) / 2 + 42;
    const kinds = [5, 8, 12, 18].map((h, k) => {
      const tex = nightTex(91 + k);
      tex.repeat.set(1, 1);
      const geo = new THREE.BoxGeometry(4, h, 4).translate(0, h / 2, 0);
      // windows keep their size: the texture repeats along the wall instead of stretching
      const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1, uv.getY(i) * (h / 4));
      const wall = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.75, roughness: 0.8 });
      const top = new THREE.MeshStandardMaterial({ color: '#141a2e', roughness: 0.9 });
      return { geo, mats: [wall, wall, top, top, wall, wall], at: [] as THREE.Matrix4[] };
    });
    for (let i = 0; i < 170; i++) {
      const a = rand() * Math.PI * 2;
      const d = r0 + rand() * 60;
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d * 0.9;
      // keep the long streets open, so they run out of town between the towers
      if (hz.some((h) => Math.abs(z - h) < 4.2)) continue;
      const kind = kinds[Math.min(3, Math.floor(Math.pow(rand(), 1.6) * 4))]!;
      const s = 0.8 + rand() * 0.6;
      kind.at.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), this.q.setFromAxisAngle(this.up, Math.round(rand() * 4) * (Math.PI / 2)), new THREE.Vector3(s, 0.7 + rand() * 0.45, s)));
    }
    for (const k of kinds) {
      const im = new THREE.InstancedMesh(k.geo, k.mats, Math.max(1, k.at.length));
      k.at.forEach((m, i) => im.setMatrixAt(i, m));
      im.count = k.at.length;
      this.group.add(im);
    }
  }

  // -------------------------------------------------------------------------------------------- motion

  update(now: number, eye: THREE.Vector3): void {
    this.sky.position.copy(eye);
    const t = now / 1000;
    const [a, b] = this.span;
    const len = b - a;
    for (const mv of this.movers) {
      const d = (t * mv.speed + mv.offset) % len;
      const x = mv.dir > 0 ? a + d : b - d;
      this.m.makeRotationY(mv.dir > 0 ? 0 : Math.PI).setPosition(x, 0.01, mv.z);
      for (const im of this.cars) im.setMatrixAt(mv.index, this.m);
    }
    if (this.movers.length) for (const im of this.cars) im.instanceMatrix.needsUpdate = true;

    const path = this.busPath;
    if (this.bus && path) {
      // drive in from far away, wait at each stop, drive out the other side
      let left = t % path.total;
      let x = path.x0;
      for (const s of path.stops) {
        const run = (s.x - x) / BUS_SPEED;
        if (left < run) break;
        left -= run;
        x = s.x;
        if (left < s.dwell) {
          left = 0;
          break;
        }
        left -= s.dwell;
      }
      x = Math.min(path.x1, x + left * BUS_SPEED);
      this.bus.position.copy(this.p.set(x, 0.01, this.busLane));
    }
  }

  dispose(): void {
    const seen = new Set<unknown>();
    for (const root of [this.group, this.flow]) root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !seen.has(m.geometry)) {
        seen.add(m.geometry);
        m.geometry.dispose();
      }
      for (const mat of m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : []) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        const map = (mat as THREE.MeshStandardMaterial).map;
        if (map && !seen.has(map)) {
          seen.add(map);
          map.dispose();
        }
        mat.dispose();
      }
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
  }
}

const BUS_SPEED = 3.4;
/** The sky at the horizon. The fog uses it too, so the far ground melts into the sky. */
export const SKY_HORIZON = '#3a3566';

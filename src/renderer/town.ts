import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Analysis, Connection, Feature, FileLink, Layer, LinkKind } from '../shared/types.js';
import type { CvEvent } from '../shared/events.js';
import { dress, facadeFor, floorMaterials, houseTrim, roofPiece, storeyMaterials, styleFor, type BuildingStyle } from './buildings.js';
import { City, CURB, ROAD, SKY_HORIZON, type Rect } from './city.js';

/** Every block is colored by the layer its file belongs to, so one building shows how a feature is built. */
export const LAYER_COLOR: Record<Layer, string> = { frontend: '#19c6e6', backend: '#ff9f43', database: '#8a5cff', tests: '#5be37a' };
const SERVICE_COLOR = '#ffd23f';

/** How each kind of link is drawn. */
export const LINK_COLOR: Record<LinkKind, string> = { calls: '#19e6ff', imports: '#8f9ad8', stores: '#b78bff', uses: '#ffd23f', tests: '#5be37a' };
export type LinkMode = 'main' | 'all' | 'off';

interface Link {
  edge: Connection;
  from: Building;
  to: Building;
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Mesh;
  packet: THREE.Mesh;
  phase: number;
  visible: boolean;
}
const DISTRICT_X = 12.5;
const DISTRICT_Z = 9;
const BUILDING_STEP = 3.5;
const SERVICE_GAP = 4.5;

function layerGuess(path: string): Layer {
  const p = path.toLowerCase();
  if (/(^|\/)(tests?|__tests__|e2e|specs?)\//.test(p) || /(\.test\.|\.spec\.|(^|\/)test_)/.test(p)) return 'tests';
  if (/\.(sql|prisma)$/.test(p) || /(^|\/)(alembic|migrations?|models)\//.test(p)) return 'database';
  if (/\.(tsx|jsx|vue|svelte)$/.test(p)) return 'frontend';
  return 'backend';
}
const MAX_FLOORS = 24;

interface Floor {
  mesh: THREE.Mesh;
  path: string;
  isNew: boolean;
  /** A failed test or check points at this file. */
  bad?: boolean;
  /** How this block is linked to the selected block, when it is. */
  rel?: LinkKind;
  /** What part of a house this file is: the door, a window, a floor or a piece of roof. */
  role?: Role;
  /** A part that glows a little by itself, like a lit window. */
  base?: string;
}

/** The parts of a house. Each part is one file, and the kind of part says what the file is for. */
export type Role = 'door' | 'window' | 'floor' | 'roof';
export const ROLE_NAME: Record<Role, string> = { door: 'Door', window: 'Window', floor: 'Floor', roof: 'Roof' };

const HOUSE_W = 3.4;
const HOUSE_D = 2.8;
const WINDOW_X = [-1.25, -0.45, 0.45, 1.25];
const ENTRY_FRONT = /(page|screen|index|home|app|main|list|login|view)/i;
const ENTRY_BACK = /(route|url|view|api|controller|handler|main|index|server)/i;

/** A wire between two blocks: drawn only for the selected block, with a packet moving the way the link points. */
interface Wire {
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Mesh;
  packet: THREE.Mesh;
  phase: number;
}

/** One feature, laid out as a small district: a pad with its own label and one separate building per layer. */
interface District {
  id: string;
  name: string;
  x: number;
  z: number;
  group: THREE.Group;
  label: HTMLDivElement;
  buildings: Building[];
  /** The label's size on screen, measured when its text changes, so labels can be kept from covering each other. */
  lw?: number;
  lh?: number;
}

/** Uncommitted work in one feature: how many of its files changed, and the lines added and removed. */
export interface FeatureChanges {
  n: number;
  add: number;
  del: number;
}

interface Building {
  feature: Feature;
  layer: Layer;
  district: District;
  group: THREE.Group;
  floors: Floor[];
  color: THREE.Color;
  width: number;
  /** Height of one block. Buildings with many files get thinner blocks so no tower hides the rest. */
  fh: number;
  service: boolean;
  /** The parts on top of the last floor (roof, sign, chimney). Moves up when a floor is added. */
  roof: THREE.Group | null;
  /** A house: one building for a whole feature, whose door, windows, floors and roof are its files. */
  house?: { storeys: number; windows: number; tests: Floor[] };
  /** Top of the walls, above the building's own ground. */
  height: number;
  fire: THREE.Group;
  failed: boolean;
  activeUntil: number;
}

export interface Pick {
  /** The building that was clicked: `<feature id>:<layer>`. */
  buildingId: string;
  featureId: string;
  featureName: string;
  path: string;
}

/** A town of districts: one per feature, each with separate frontend, backend and test buildings, one block per file. Drag to rotate, wheel to zoom. */
export class Town {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
  private controls: OrbitControls;
  private buildings = new Map<string, Building>();
  private districts: District[] = [];
  private links: Link[] = [];
  private linkMode: LinkMode = 'main';
  private focusB: Building | null = null;
  private linkGroup = new THREE.Group();
  private pulses: { floor: Floor; start: number }[] = [];
  private raf = 0;
  /** One vector reused every frame, instead of a new one per label per frame. */
  private spot = new THREE.Vector3();
  private ro: ResizeObserver;
  private labels: HTMLDivElement;
  private down = { x: 0, y: 0 };
  private onPick: (p: Pick | null) => void = () => undefined;
  private selected: Floor | null = null;
  private hovered: Floor | null = null;
  private fileLinks: FileLink[] = [];
  private floorByPath = new Map<string, { b: Building; floor: Floor }>();
  private meshes: THREE.Mesh[] = [];
  private wires: Wire[] = [];
  private wireGroup = new THREE.Group();
  private tip: HTMLDivElement;
  private city: City | null = null;
  private holoGrid: THREE.GridHelper | null = null;
  private sun: THREE.DirectionalLight;
  private center = new THREE.Vector3();
  private extent = 16;
  private wide = false;
  private style: BuildingStyle = 'workshop';
  private notes: Record<string, string> = {};
  /** Entry files the agent named: each is the door of its house. */
  private entries = new Set<string>();
  private holo = false;
  private fog: THREE.Fog | null = null;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor('#0D1226');
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';

    this.labels = document.createElement('div');
    this.labels.className = 'cv-labels';
    host.appendChild(this.labels);

    // dusk: a cool sky, a warm low sun that casts shadows, and the far ground fading into the horizon
    this.fog = new THREE.Fog(SKY_HORIZON, 60, 220);
    this.scene.fog = this.fog;
    this.scene.add(new THREE.HemisphereLight('#a9bcff', '#3a2e2a', 1.25));
    this.sun = new THREE.DirectionalLight('#ffd3a1', 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.linkGroup);
    this.scene.add(this.wireGroup);
    this.tip = document.createElement('div');
    this.tip.className = 'cv-tip';
    this.tip.style.display = 'none';
    this.labels.appendChild(this.tip);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 120;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }));
    dom.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5) this.pickAt(e.clientX, e.clientY);
    });
    dom.addEventListener('pointermove', (e) => {
      if (e.buttons === 0) this.hoverAt(e.clientX, e.clientY);
    });
    dom.addEventListener('pointerleave', () => this.clearHover());

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.setProject(null);
    this.loop();
  }

  setOnPick(fn: (p: Pick | null) => void): void {
    this.onPick = fn;
  }

  /** Builds the town from an analyzed project. Passing null shows an empty ground. */
  setProject(a: Analysis | null): void {
    for (const d of this.districts) {
      this.scene.remove(d.group);
      d.label.remove();
    }
    this.clearLinks();
    this.clearWires();
    this.districts = [];
    this.buildings.clear();
    this.floorByPath.clear();
    this.meshes = [];
    this.fileLinks = a?.fileLinks ?? [];
    this.pulses = [];
    this.selected = null;
    this.hovered = null;
    this.tip.style.display = 'none';
    for (const child of [...this.scene.children]) if (child.userData.ground) this.scene.remove(child);
    if (this.city) {
      this.scene.remove(this.city.group, this.city.flow);
      this.city.dispose();
      this.city = null;
    }

    this.style = styleFor(a?.flow);
    this.notes = a?.notes ?? {};
    this.entries = new Set((a?.flow?.steps ?? []).map((s) => s.entry ?? '').filter(Boolean));
    const all = a?.features ?? [];
    // When the project matches a known kind of app, the districts stand in the order of its user flow and carry the step number.
    const stepOf = new Map<string, number>();
    if (a?.flow && a.flow.template.id !== 'general') {
      a.flow.steps.forEach((s, i) => {
        const main = s.features[0];
        if (s.found && main && !stepOf.has(main)) stepOf.set(main, i + 1);
      });
    }
    const app = all.filter((f) => f.kind !== 'database').sort((x, y) => (stepOf.get(x.id) ?? 99) - (stepOf.get(y.id) ?? 99));
    const db = all.find((f) => f.kind === 'database');
    const services = (a?.stack.services ?? []).slice(0, 8);
    // The steps of the flow stand side by side on one street, in order; everything else sits in the rows behind it.
    const onStreet = app.filter((f) => stepOf.has(f.id)).length;
    const cols = onStreet >= 2 ? onStreet : Math.max(1, Math.ceil(Math.sqrt(app.length * 1.3 || 1)));
    const rows = Math.ceil(app.length / cols) || 1;
    const xC = ((cols - 1) * DISTRICT_X) / 2;
    const zMin = db ? -DISTRICT_Z : 0;
    const zMax = (rows - 1 + (services.length ? 1 : 0)) * DISTRICT_Z;
    const w = Math.max(cols * DISTRICT_X, services.length * SERVICE_GAP) + 4;
    const d = zMax - zMin + DISTRICT_Z + 1;
    this.extent = Math.max(w, d) + 8;
    this.wide = w > d * 1.6;

    /** Makes one district and puts a separate building in it for each of the given layers. */
    const makeDistrict = (f: Feature, x: number, z: number, layers: Layer[], width: number, extra = '', service = false): void => {
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      const n = stepOf.get(f.id);
      const dist: District = { id: f.id, name: f.name, x, z, group, label: this.makeLabel(n ? `${n} · ${f.name}` : f.name, n ? `${extra} step` : extra), buildings: [] };
      const step = service ? 0 : Math.max(BUILDING_STEP, width + 0.9);
      // a paved plaza on the lawn
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(service ? 3 : layers.length * step + 0.6, 0.06, service ? 3 : width + 1.2),
        new THREE.MeshStandardMaterial({ color: service ? '#a9aebb' : '#b7bcc8', roughness: 0.95 }),
      );
      pad.position.y = CURB + 0.03;
      pad.receiveShadow = true;
      pad.userData.pad = true;
      group.add(pad);
      layers.forEach((layer, k) => {
        const files = f.files.filter((file) => file.layer === layer);
        const bf: Feature = { ...f, id: `${f.id}:${layer}`, files };
        const bg = new THREE.Group();
        bg.position.set((k - (layers.length - 1) / 2) * step, CURB + 0.02, 0);
        const b: Building = {
          feature: bf, layer, district: dist, group: bg, floors: [], color: new THREE.Color(service ? SERVICE_COLOR : LAYER_COLOR[layer]), width, service,
          fh: service ? 0.9 : Math.min(0.92, Math.max(0.3, 8 / Math.max(1, Math.min(files.length, MAX_FLOORS)))),
          roof: null, height: 0, fire: this.makeFire(), failed: false, activeUntil: 0,
        };
        b.fire.visible = false;
        bg.add(b.fire);
        if (!service) {
          // Street-level parts and the roof of this town's building style; the floors between them are the files.
          const parts = dress(this.style, width, layer, b.color);
          for (const part of [parts.base, parts.roof]) part.traverse((o) => (o.userData.trim = true));
          b.roof = parts.roof;
          bg.add(parts.base, parts.roof);
        }
        if (service) for (let n = 0; n < 2; n++) this.addFloor(b, '', false, layer, SERVICE_COLOR);
        else files.slice(0, MAX_FLOORS).forEach((file) => this.addFloor(b, file.path, false, layer));
        group.add(bg);
        dist.buildings.push(b);
        this.buildings.set(bf.id, b);
      });
      this.scene.add(group);
      this.districts.push(dist);
    };

    app.forEach((f, i) => {
      const n = stepOf.get(f.id);
      this.makeHouse(f, (i % cols) * DISTRICT_X, Math.floor(i / cols) * DISTRICT_Z, n ? `${n} · ${f.name}` : f.name, n ? 'step' : '');
    });
    if (db) makeDistrict(db, xC, -DISTRICT_Z, ['database'], 5.2, 'db');
    services.forEach((name, i) => {
      const fake: Feature = { id: `svc-${name}`, name, kind: 'feature', path: '', files: [], layers: { frontend: 0, backend: 0, database: 0, tests: 0 } };
      makeDistrict(fake, xC + (i - (services.length - 1) / 2) * SERVICE_GAP, zMax, ['backend'], 1.8, 'svc', true);
    });

    // The city around the houses: streets between the blocks, a bus that drives the user flow from step to step.
    const clear: Rect[] = [];
    for (const dist of this.districts) {
      if (dist.buildings.some((b) => b.house)) {
        clear.push({ x0: dist.x - HOUSE_W / 2 - 0.9, x1: dist.x + HOUSE_W / 2 + 0.9, z0: dist.z - HOUSE_D / 2 - 0.8, z1: dist.z + HOUSE_D / 2 + 0.7 });
        clear.push({ x0: dist.x - 0.7, x1: dist.x + 0.7, z0: dist.z, z1: dist.z + DISTRICT_Z / 2 - ROAD / 2 });
      } else {
        const r = dist.buildings[0]?.service ? 2 : 4.2;
        clear.push({ x0: dist.x - r, x1: dist.x + r, z0: dist.z - r, z1: dist.z + r });
      }
    }
    const stops = this.districts.filter((d) => stepOf.has(d.id)).sort((x, y) => stepOf.get(x.id)! - stepOf.get(y.id)!);
    const built = new Set(app.map((_, i) => `${i % cols},${Math.floor(i / cols)}`));
    const xLo = Math.min(-DISTRICT_X / 2 - ROAD / 2 - 4, xC - w / 2 - 2);
    const xHi = Math.max((cols - 0.5) * DISTRICT_X + ROAD / 2 + 4, xC + w / 2 + 2);
    const zLo = db ? -DISTRICT_Z - 5 : -DISTRICT_Z / 2 - ROAD / 2 - 4;
    const zHi = services.length ? zMax + 4 : (rows - 0.5) * DISTRICT_Z + ROAD / 2 + 4;
    this.city = new City({
      cols, rows, dx: DISTRICT_X, dz: DISTRICT_Z, built, xLo, xHi, zLo, zHi, clear,
      // all steps stand in row 0, left to right, so the bus can drive them in order along the street in front
      stops: stops.every((d) => d.z === 0) ? stops.map((d) => d.x + 1.9) : [],
    });
    this.scene.add(this.city.group, this.city.flow);
    if (!this.holoGrid) {
      this.holoGrid = new THREE.GridHelper(1, 1, '#2fd6ee', '#2fd6ee');
      this.scene.add(this.holoGrid);
    }
    const span = Math.max(xHi - xLo, zHi - zLo);
    // a GridHelper keeps its colours in its geometry, so the new one is made in the hologram colour too
    const fresh = new THREE.GridHelper(span, Math.round(span / 2.2), '#2fd6ee', '#2fd6ee');
    this.holoGrid.geometry.dispose();
    this.holoGrid.geometry = fresh.geometry;
    fresh.material.dispose();
    this.holoGrid.position.set((xLo + xHi) / 2, 0.01, (zLo + zHi) / 2);

    // the sun's shadows cover the whole town
    const half = span / 2 + 6;
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = span * 2 + 120;
    cam.updateProjectionMatrix();
    this.sun.target.position.set((xLo + xHi) / 2, 0, (zLo + zHi) / 2);
    this.sun.position.copy(this.sun.target.position).add(new THREE.Vector3(0.38, 0.62, 0.7).normalize().multiplyScalar(span + 40));
    this.fog!.near = this.extent * 1.1;
    this.fog!.far = this.extent * 4 + 90;
    for (const dist of this.districts) this.castShadows(dist.group);

    this.center.set(xC, 3, (zMin + zMax) / 2);
    this.buildLinks(a?.connections ?? []);
    this.overview();
    this.applyHologram();
  }

  /** Hologram look: the town turns see-through with glowing outlines, so a camera picture can show behind it. */
  setHologram(on: boolean): void {
    this.holo = on;
    this.applyHologram();
  }

  private applyHologram(): void {
    const on = this.holo;
    this.renderer.setClearColor('#0D1226', on ? 0 : 1);
    this.scene.fog = on ? null : this.fog;
    // the city is scenery: in hologram mode only the houses, the database, the services and the flow stay
    if (this.city) this.city.group.visible = !on;
    for (const d of this.districts) for (const o of d.group.children) if (o.userData.pad) o.visible = !on;
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.userData.trim) {
        // Doors, roofs and chimneys turn to faint glass too, so the floors (the files) stay the thing you aim at.
        for (const m of this.mats(o)) {
          m.transparent = on;
          m.opacity = on ? 0.3 : 1;
          m.depthWrite = !on;
        }
        return;
      }
      if (!o.userData.floor) return;
      for (const mat of this.mats(o)) {
        mat.transparent = on;
        mat.opacity = on ? 0.42 : 1;
        mat.depthWrite = !on;
      }
      let edges = o.getObjectByName('holo-edges') as THREE.LineSegments | undefined;
      if (on && !edges) {
        edges = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry), new THREE.LineBasicMaterial({ color: '#5cf2ff', transparent: true, opacity: 0.95 }));
        edges.name = 'holo-edges';
        o.add(edges);
      }
      if (edges) edges.visible = on;
    });
    this.scene.traverse((o) => {
      if (o instanceof THREE.GridHelper) o.visible = on;
    });
  }

  // ------------------------------------------------------------------------------------------ links

  private clearLinks(): void {
    for (const l of this.links) {
      this.linkGroup.remove(l.line, l.packet);
      l.line.geometry.dispose();
      (l.line.material as THREE.Material).dispose();
      l.packet.geometry.dispose();
      (l.packet.material as THREE.Material).dispose();
    }
    this.links = [];
    this.focusB = null;
  }

  private anchor(b: Building): THREE.Vector3 {
    return new THREE.Vector3(b.district.x + b.group.position.x, b.group.position.y + b.height + (b.roof || b.house ? 1.1 : 0.25), b.district.z + b.group.position.z);
  }

  /** One curved pipe between two buildings, with a small packet that travels along it. */
  private buildLinks(edges: Connection[]): void {
    for (const e of edges) {
      const from = this.buildings.get(e.from);
      const to = this.buildings.get(e.to);
      if (!from || !to || from === to) continue;
      const a = this.anchor(from);
      const c = this.anchor(to);
      const mid = a.clone().add(c).multiplyScalar(0.5);
      mid.y = Math.max(a.y, c.y) + 1.5 + a.distanceTo(c) * 0.2;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, c);
      const color = LINK_COLOR[e.kind];
      const radius = 0.05 + Math.min(0.09, e.weight * 0.004);
      const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, radius, 5, false), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55 }));
      const packet = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      line.visible = false;
      packet.visible = false;
      this.linkGroup.add(line, packet);
      this.links.push({ edge: e, from, to, curve, line, packet, phase: Math.random(), visible: false });
    }
    this.applyLinks();
  }

  private applyLinks(): void {
    const focus = this.focusB;
    for (const l of this.links) {
      const main = l.edge.kind === 'calls' || l.edge.kind === 'stores' || l.edge.kind === 'uses';
      l.visible = focus ? l.from === focus || l.to === focus : this.linkMode === 'all' || (this.linkMode === 'main' && main);
      l.line.visible = l.visible;
      l.packet.visible = l.visible;
      (l.line.material as THREE.MeshBasicMaterial).opacity = focus ? 0.95 : 0.5;
    }
  }

  /** The building style this town is drawn in, chosen from the kind of app. */
  getStyle(): BuildingStyle {
    return this.style;
  }

  setLinkMode(mode: LinkMode): void {
    this.linkMode = mode;
    this.applyLinks();
  }

  /** Shows only the links of one building, or all of them again when null. */
  /** Marks each house that has uncommitted work with a badge on its label: how many of its files changed. */
  setChanges(byFeature: Record<string, FeatureChanges>): void {
    for (const d of this.districts) {
      const c = byFeature[d.id];
      let badge = d.label.querySelector<HTMLElement>('.chg');
      if (!c || c.n === 0) {
        if (badge) {
          badge.remove();
          d.lw = undefined;
        }
        d.label.classList.remove('changed');
        continue;
      }
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'chg';
        d.label.appendChild(badge);
      }
      const text = `${c.n} changed`;
      if (badge.textContent !== text) {
        badge.textContent = text;
        d.lw = undefined;
      }
      d.label.title = `${c.n} file${c.n === 1 ? '' : 's'} changed and not committed: +${c.add} −${c.del} lines`;
      d.label.classList.add('changed');
    }
  }

  focusBuilding(id: string | null): void {
    this.focusB = id ? (this.buildings.get(id) ?? null) : null;
    this.applyLinks();
  }

  /** Puts each house's label above it. Nearer labels keep their spot; one that would cover another moves up above it. */
  private placeLabels(rect: DOMRect, now: number): void {
    const spots: { d: District; x: number; y: number }[] = [];
    for (const d of this.districts) {
      const top = Math.max(0.5, ...d.buildings.map((b) => b.height));
      const v = this.spot.set(d.x, top + 2.4, d.z).project(this.camera);
      const hidden = v.z > 1;
      d.label.style.display = hidden ? 'none' : 'block';
      d.label.classList.toggle('active', d.buildings.some((b) => now < b.activeUntil));
      if (hidden) continue;
      if (d.lw === undefined || !d.lh) {
        d.lw = d.label.offsetWidth;
        d.lh = d.label.offsetHeight;
      }
      spots.push({ d, x: ((v.x + 1) / 2) * rect.width, y: ((1 - v.y) / 2) * rect.height });
    }
    // Lower on screen is nearer the camera: those are placed first.
    spots.sort((a, b) => b.y - a.y);
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    for (const s of spots) {
      const w = s.d.lw ?? 0, h = s.d.lh ?? 0;
      let y = s.y;
      for (let tries = 0; tries < 8; tries++) {
        const l = s.x - w / 2, r = s.x + w / 2;
        const hit = placed.find((p) => l < p.r + 4 && r > p.l - 4 && y - h < p.b + 3 && y > p.t - 3);
        if (!hit) break;
        y = hit.t - 3;
      }
      placed.push({ l: s.x - w / 2, r: s.x + w / 2, t: y - h, b: y });
      s.d.label.style.transform = `translate(${s.x}px, ${y}px) translate(-50%, -100%)`;
    }
  }

  private makeLabel(name: string, extra = ''): HTMLDivElement {
    const el = document.createElement('div');
    el.className = `cv-label ${extra}`.trim();
    el.textContent = name;
    this.labels.appendChild(el);
    return el;
  }

  private makeFire(): THREE.Group {
    const g = new THREE.Group();
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.45), new THREE.MeshBasicMaterial({ color: i % 2 ? '#ff4d1f' : '#ffb02e' }));
      m.position.set((Math.random() - 0.5) * 2.4, 0, (Math.random() - 0.5) * 2.4);
      m.userData.phase = Math.random() * 6;
      g.add(m);
    }
    return g;
  }

  /** Registers one mesh as the part of a building that stands for one file. */
  private addPart(b: Building, mesh: THREE.Mesh, path: string, role: Role): Floor {
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: '#000000', transparent: true, opacity: 0.35 }));
    mesh.add(edges);
    const floor: Floor = { mesh, path, isNew: false, role };
    mesh.userData.floor = floor;
    mesh.userData.building = b;
    b.group.add(mesh);
    b.floors.push(floor);
    this.meshes.push(mesh);
    if (path) this.floorByPath.set(path, { b, floor });
    return floor;
  }

  private houseWindow(b: Building, path: string, slot: number): Floor {
    // The ground storey has the door in the middle, so it holds two windows; every storey above holds four.
    const storey = slot < 2 ? 0 : 1 + Math.floor((slot - 2) / 4);
    const x = slot < 2 ? WINDOW_X[slot * 3]! : WINDOW_X[(slot - 2) % 4]!;
    const h = b.fh * 0.56;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, h, 0.1),
      new THREE.MeshStandardMaterial({ color: '#8fe6f7', roughness: 0.15, metalness: 0.3, emissive: '#0f6f88' }),
    );
    mesh.position.set(x, storey * b.fh + b.fh * 0.54, HOUSE_D / 2 + 0.03);
    // a white frame, a cross bar and a sill: plain structure around the glass, which is the file
    const frameMat = new THREE.MeshStandardMaterial({ color: '#eef0f6', roughness: 0.6 });
    const bits: [number, number, number, number, number, number][] = [
      [0.72, 0.06, 0.12, 0, h / 2 + 0.03, 0], [0.72, 0.06, 0.12, 0, -h / 2 - 0.03, 0], [0.06, h, 0.12, -0.33, 0, 0], [0.06, h, 0.12, 0.33, 0, 0],
      [0.035, h, 0.12, 0, 0, 0.005], [0.82, 0.05, 0.2, 0, -h / 2 - 0.08, 0.04],
    ];
    for (const [bw, bh, bd, px, py, pz] of bits) {
      const bit = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), frameMat);
      bit.position.set(px, py, pz);
      bit.userData.trim = true;
      bit.castShadow = true;
      mesh.add(bit);
    }
    const part = this.addPart(b, mesh, path, 'window');
    part.base = '#0f6f88';
    return part;
  }

  private houseStorey(b: Building, i: number, path: string): Floor | null {
    // Real walls in the house's own colour. A storey that is a file carries a band in the backend colour at its foot.
    const color = b.color.clone().offsetHSL(0, 0, i % 2 ? 0.02 : -0.02);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(HOUSE_W, b.fh * 0.97, HOUSE_D), storeyMaterials(this.style, color, HOUSE_W, HOUSE_D, path ? LAYER_COLOR.backend : ''));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.y = i * b.fh + b.fh / 2;
    if (path) return this.addPart(b, mesh, path, 'floor');
    // A storey with no file behind it is plain structure: it cannot be picked.
    mesh.userData.trim = true;
    b.group.add(mesh);
    return null;
  }

  /** Lays the roof: one piece per test file, side by side from the street to the back. */
  private houseRoof(b: Building): void {
    const tests = b.house!.tests;
    tests.forEach((f, k) => {
      const depth = HOUSE_D / tests.length;
      // A piece keeps the depth it was built with; when a test file joins later, every piece is squeezed to fit.
      const built = f.mesh.userData.depth as number | undefined;
      if (built) f.mesh.scale.z = depth / built;
      f.mesh.position.set(0, b.height, (k - (tests.length - 1) / 2) * depth);
    });
  }

  /** One feature as one house. Each part is a file: the door is the way in, windows are what people see (frontend),
   * floors are the work inside (backend), and the roof is what protects it (tests). A house with no tests has no roof. */
  private makeHouse(f: Feature, x: number, z: number, label: string, extra: string): void {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const dist: District = { id: f.id, name: f.name, x, z, group, label: this.makeLabel(label, extra), buildings: [] };
    // a low plinth the house stands on, a step up from the lawn
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(HOUSE_W + 0.3, 0.08, HOUSE_D + 0.3), new THREE.MeshStandardMaterial({ color: '#6f7380', roughness: 0.95 }));
    plinth.position.y = CURB + 0.04;
    plinth.receiveShadow = true;
    plinth.userData.pad = true;
    group.add(plinth);

    const of = (layer: Layer): typeof f.files => f.files.filter((file) => file.layer === layer);
    const front = of('frontend'), back = of('backend').slice(0, MAX_FLOORS), tests = of('tests').slice(0, 12);
    // The door is the file people come in through: a page or screen, or for a feature with no screens its routes.
    const name = (p: string): string => p.split('/').pop() ?? p;
    const entry = f.files.find((x) => this.entries.has(x.path) && x.layer !== 'tests') ?? front.find((x) => ENTRY_FRONT.test(name(x.path))) ?? front[0] ?? back.find((x) => ENTRY_BACK.test(name(x.path)));
    const windows = front.filter((x) => x !== entry).slice(0, 2 + (MAX_FLOORS - 1) * 4);
    const floors = back.filter((x) => x !== entry);
    const storeys = Math.max(1, floors.length, windows.length <= 2 ? 1 : 1 + Math.ceil((windows.length - 2) / 4));

    const bg = new THREE.Group();
    bg.position.y = CURB + 0.08;
    const b: Building = {
      feature: { ...f, id: `${f.id}:house` }, layer: 'backend', district: dist, group: bg, floors: [], color: facadeFor(this.style, f.id),
      width: HOUSE_W, fh: Math.min(1.3, Math.max(0.55, 10 / storeys)), service: false, roof: null, height: 0,
      house: { storeys, windows: 0, tests: [] }, fire: this.makeFire(), failed: false, activeUntil: 0,
    };
    b.height = storeys * b.fh;
    b.fire.visible = false;
    bg.add(b.fire);

    for (let i = 0; i < storeys; i++) this.houseStorey(b, i, floors[i]?.path ?? '');
    windows.forEach((w) => this.houseWindow(b, w.path, b.house!.windows++));
    // the door, in a frame
    const dh = Math.min(1.05, b.fh * 0.84);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.98, dh + 0.1, 0.08), new THREE.MeshStandardMaterial({ color: '#f2f4ff', roughness: 0.7 }));
    frame.position.set(0, (dh + 0.1) / 2, HOUSE_D / 2 + 0.02);
    frame.userData.trim = true;
    bg.add(frame);
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(0.78, dh, 0.14),
      new THREE.MeshStandardMaterial({ color: entry ? '#ffd23f' : '#3a4157', roughness: 0.6, emissive: entry ? '#6b5200' : '#000000' }),
    );
    door.position.set(0, dh / 2, HOUSE_D / 2 + 0.05);
    if (entry) this.addPart(b, door, entry.path, 'door').base = '#6b5200';
    else {
      door.userData.trim = true;
      bg.add(door);
    }
    for (const t of tests) this.houseTest(b, t.path, HOUSE_D / tests.length);
    this.houseRoof(b);
    // street-level trim of the town's style (awning, columns, canopy); plain structure, not files
    const trim = houseTrim(this.style, HOUSE_W, HOUSE_D, b.fh);
    trim.traverse((o) => (o.userData.trim = true));
    bg.add(trim);

    group.add(bg);
    dist.buildings.push(b);
    for (const key of ['house', 'frontend', 'backend', 'tests']) this.buildings.set(`${f.id}:${key}`, b);
    this.scene.add(group);
    this.districts.push(dist);
  }

  /** One test file as one piece of the roof. */
  private houseTest(b: Building, path: string, depth: number): Floor {
    const mesh = roofPiece(this.style, HOUSE_W, depth, LAYER_COLOR.tests);
    mesh.userData.depth = depth;
    const part = this.addPart(b, mesh, path, 'roof');
    b.house!.tests.push(part);
    return part;
  }

  /** A file that appeared after the town was built joins its house: a new window, a new floor under the roof, or a
   * new piece of roof for a test. */
  private growHouse(b: Building, path: string, layer: Layer): Floor | null {
    const h = b.house!;
    if (layer === 'tests') {
      if (h.tests.length >= 12) return null;
      const part = this.houseTest(b, path, HOUSE_D / (h.tests.length + 1));
      this.houseRoof(b);
      return part;
    }
    if (layer === 'frontend' && h.windows < 2 + (h.storeys - 1) * 4) return this.houseWindow(b, path, h.windows++);
    if (layer !== 'backend' || h.storeys >= MAX_FLOORS) return null;
    const floor = this.houseStorey(b, h.storeys++, path);
    b.height = h.storeys * b.fh;
    this.houseRoof(b);
    return floor;
  }

  private addFloor(b: Building, path: string, isNew: boolean, layer: Layer = 'backend', color?: string): Floor {
    const i = b.floors.length;
    const base = new THREE.Color(color ?? LAYER_COLOR[layer]).offsetHSL(0, 0, i % 2 ? 0.04 : -0.04);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(b.width, b.fh * 0.96, b.width),
      b.service ? new THREE.MeshStandardMaterial({ color: base, roughness: 0.85, emissive: '#000000' }) : floorMaterials(this.style, base, b.width),
    );
    mesh.position.y = i * b.fh + b.fh / 2;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: '#000000', transparent: true, opacity: 0.35 }));
    mesh.add(edges);
    const floor: Floor = { mesh, path, isNew };
    mesh.userData.floor = floor;
    mesh.userData.building = b;
    b.group.add(mesh);
    b.floors.push(floor);
    this.meshes.push(mesh);
    b.height = b.floors.length * b.fh;
    if (b.roof) b.roof.position.y = b.height;
    if (path) this.floorByPath.set(path, { b, floor });
    return floor;
  }

  private castShadows(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.material instanceof THREE.MeshBasicMaterial) return;
      o.castShadow = true;
      o.receiveShadow = true;
    });
  }

  /** Reacts to one event: edited files pulse (new files add a block), failures set a building on fire. */
  handleEvent(e: CvEvent): void {
    const now = performance.now();
    if (e.type === 'file.change') {
      const hit = this.findFloor(e.path);
      if (hit) {
        hit.b.activeUntil = now + 4000;
        this.pulse(hit.floor);
      } else {
        const b = this.buildingFor(e.path);
        if (b) b.activeUntil = now + 4000;
        const floor = !b ? null : b.house ? this.growHouse(b, e.path, layerGuess(e.path)) : b.floors.length < MAX_FLOORS ? this.addFloor(b, e.path, true, layerGuess(e.path)) : null;
        if (floor) {
          floor.isNew = true;
          if (b) this.castShadows(b.group);
          this.pulse(floor);
          if (this.holo) this.applyHologram();
        }
      }
    } else if (e.type === 'step.fail' || (e.type === 'run.end' && e.status === 'fail' && e.problem)) {
      const file = e.type === 'step.fail' ? (e.problem.file ?? e.path) : e.problem?.file;
      const hit = file ? this.findFloor(file) : undefined;
      const b = hit?.b ?? (file ? this.buildingFor(file) : undefined);
      if (b) this.setFailed(b, true, hit?.floor);
    } else if (e.type === 'run.end' && e.status === 'pass') {
      for (const b of this.buildings.values()) this.setFailed(b, false);
    }
  }

  private setFailed(b: Building, failed: boolean, floor?: Floor): void {
    b.failed = failed;
    b.fire.visible = failed;
    b.district.label.classList.toggle('bad', b.district.buildings.some((x) => x.failed));
    for (const f of b.floors) {
      f.bad = failed && (!floor || f === floor);
      this.paint(f);
    }
    if (failed) b.fire.position.y = b.height + (b.roof || b.house ? 1.2 : 0.6);
  }

  private findFloor(path: string): { b: Building; floor: Floor } | undefined {
    const p = path.replace(/\\/g, '/');
    for (const b of this.buildings.values()) {
      const floor = b.floors.find((f) => f.path === p || p.endsWith('/' + f.path) || f.path.endsWith('/' + p));
      if (floor) return { b, floor };
    }
    return undefined;
  }

  /** The building a new file belongs to: of the same layer when there is one, and the one whose files share the most of its folder. */
  private buildingFor(path: string): Building | undefined {
    const dir = path.split('/').slice(0, -1);
    const layer = layerGuess(path);
    const all = [...this.buildings.values()].filter((b) => !b.service);
    // A house holds every layer of its feature, so any house can take the file; the folder decides which.
    // The database has a building of its own, even in a town of houses: a new migration or model goes there.
    const stores = layer === 'database' ? all.filter((b) => !b.house && b.layer === 'database') : [];
    if (stores.length === 1) return stores[0];
    const houses = all.filter((b) => b.house);
    const pool = stores.length ? stores : houses.length ? houses : all.some((b) => b.layer === layer) ? all.filter((b) => b.layer === layer) : all;
    let best: Building | undefined;
    let score = -1;
    for (const b of pool) {
      for (const f of b.feature.files) {
        const parts = f.path.split('/').slice(0, -1);
        let n = 0;
        while (n < parts.length && n < dir.length && parts[n] === dir[n]) n++;
        if (n > score) {
          score = n;
          best = b;
        }
      }
    }
    return best ?? pool[0];
  }

  private pulse(floor: Floor): void {
    this.pulses.push({ floor, start: performance.now() });
  }

  focusFeature(id: string): void {
    const d = this.districts.find((x) => x.id === id);
    if (!d) return;
    const h = Math.max(...d.buildings.map((b) => b.height));
    const t = new THREE.Vector3(d.x, Math.max(1.5, h / 2), d.z);
    // Far enough back that a tall house fits in view with some street around it.
    const k = Math.max(9, h * 2.2);
    this.controls.target.copy(t);
    this.camera.position.set(t.x + k, t.y + k * 0.9, t.z + k);
  }

  select(path: string | null): void {
    const old = this.selected;
    if (old) old.mesh.scale.set(1, 1, 1);
    this.selected = null;
    this.clearWires();
    if (old) this.paint(old);
    if (!path) {
      this.focusBuilding(null);
      return;
    }
    const hit = this.findFloor(path);
    if (hit) {
      this.selected = hit.floor;
      hit.floor.mesh.scale.set(1.12, 1, 1.12);
      this.paint(hit.floor);
      this.focusBuilding(hit.b.feature.id);
      this.buildWires(hit.floor);
    }
  }

  // ------------------------------------------------------------------------------------------ block wires

  private clearWires(): void {
    for (const w of this.wires) {
      this.wireGroup.remove(w.line, w.packet);
      w.line.geometry.dispose();
      (w.line.material as THREE.Material).dispose();
      w.packet.geometry.dispose();
      (w.packet.material as THREE.Material).dispose();
    }
    this.wires = [];
    for (const { floor } of this.floorByPath.values()) {
      if (floor.rel) {
        floor.rel = undefined;
        this.paint(floor);
      }
    }
  }

  /** Draws a wire from the selected block to every block its file is linked to, and lights those blocks. */
  private buildWires(sel: Floor): void {
    this.scene.updateMatrixWorld();
    const at = (f: Floor): THREE.Vector3 => f.mesh.getWorldPosition(new THREE.Vector3());
    for (const l of this.fileLinks) {
      if (l.from !== sel.path && l.to !== sel.path) continue;
      const from = this.floorByPath.get(l.from);
      const to = this.floorByPath.get(l.to);
      if (!from || !to) continue;
      const a = at(from.floor);
      const c = at(to.floor);
      const mid = a.clone().add(c).multiplyScalar(0.5);
      const flat = Math.hypot(a.x - c.x, a.z - c.z);
      // Two blocks of the same tower: bow the wire out of the front. Otherwise arc it over the roofs.
      if (flat < 0.5) mid.z += from.b.width / 2 + 1.1 + Math.abs(a.y - c.y) * 0.25;
      else mid.y = Math.max(a.y, c.y) + 1.4 + flat * 0.28;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, c);
      const color = LINK_COLOR[l.kind];
      const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.04, 5, false), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }));
      const packet = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      this.wireGroup.add(line, packet);
      this.wires.push({ curve, line, packet, phase: Math.random() });
      const other = l.from === sel.path ? to.floor : from.floor;
      other.rel = l.kind;
      this.paint(other);
    }
  }

  /** A floor has one material, or six when it carries a building style (four walls and two slabs). */
  private mats(mesh: THREE.Mesh): THREE.MeshStandardMaterial[] {
    return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[];
  }

  private glow(f: Floor, color: THREE.ColorRepresentation, scale = 1): void {
    for (const m of this.mats(f.mesh)) m.emissive.set(color).multiplyScalar(scale);
  }

  /** One place decides a block's glow, so hover, selection, links and failures never fight over it. */
  private paint(f: Floor): void {
    if (f === this.hovered) this.glow(f, '#1f7f92');
    else if (f.bad) this.glow(f, '#7a0f1a');
    else if (f === this.selected) this.glow(f, '#3b4170');
    else if (f.rel) this.glow(f, LINK_COLOR[f.rel], 0.4);
    else this.glow(f, f.base ?? '#000000');
  }

  // ------------------------------------------------------------------------------------------ pointing

  /** The block under a point of the window. `fat` (pixels) also tries a ring around the point, for a hand that cannot aim to the pixel. */
  private floorAt(clientX: number, clientY: number, fat = 0): THREE.Mesh | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    const ray = new THREE.Raycaster();
    const spots: [number, number][] = [[0, 0]];
    for (let k = 0; fat > 0 && k < 8; k++) spots.push([Math.cos((k * Math.PI) / 4) * fat, Math.sin((k * Math.PI) / 4) * fat]);
    for (const [dx, dy] of spots) {
      const ndc = new THREE.Vector2(((clientX + dx - rect.left) / rect.width) * 2 - 1, -((clientY + dy - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hit = ray.intersectObjects(this.meshes, false)[0];
      if (hit) return hit.object as THREE.Mesh;
    }
    return null;
  }

  private pickOf(mesh: THREE.Mesh): Pick {
    const floor = mesh.userData.floor as Floor;
    const b = mesh.userData.building as Building;
    return { buildingId: b.feature.id, featureId: b.district.id, featureName: b.district.name, path: floor.path };
  }

  /** Lights the block under a point and shows its file name. Used by the mouse and by the pointing hand. */
  hoverAt(clientX: number, clientY: number, fat = 0): Pick | null {
    const mesh = this.floorAt(clientX, clientY, fat);
    const floor = (mesh?.userData.floor as Floor | undefined) ?? null;
    if (floor !== this.hovered) {
      const old = this.hovered;
      this.hovered = floor;
      if (old) this.paint(old);
      if (floor) this.paint(floor);
      const b = mesh?.userData.building as Building | undefined;
      const name = floor?.path ? floor.path.split('/').pop()! : (b?.district.name ?? '');
      const note = floor?.path ? this.notes[floor.path] : undefined;
      this.tip.textContent = (floor?.role ? `${ROLE_NAME[floor.role]} · ${name}` : name) + (note ? ` — ${note}` : '');
      this.tip.style.display = floor ? 'block' : 'none';
    }
    return mesh ? this.pickOf(mesh) : null;
  }

  clearHover(): void {
    const old = this.hovered;
    this.hovered = null;
    if (old) this.paint(old);
    this.tip.style.display = 'none';
  }

  /** Selects the block under a point, the same as a mouse click there. */
  pickAt(clientX: number, clientY: number, fat = 0): Pick | null {
    const mesh = this.floorAt(clientX, clientY, fat);
    if (!mesh) {
      this.select(null);
      this.onPick(null);
      return null;
    }
    const p = this.pickOf(mesh);
    // An outside service has no file to open, but it has links to show.
    this.select(p.path || null);
    if (!p.path) this.focusBuilding(p.buildingId);
    this.onPick(p);
    return p;
  }

  // View controls: the same moves a person makes with the mouse, as buttons.
  rotate(angle: number): void {
    const off = this.camera.position.clone().sub(this.controls.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    this.camera.position.copy(this.controls.target).add(off);
  }
  tilt(delta: number): void {
    const off = this.camera.position.clone().sub(this.controls.target);
    const r = off.length();
    const polar = Math.min(Math.PI / 2 - 0.05, Math.max(0.15, Math.acos(off.y / r) + delta));
    const az = Math.atan2(off.x, off.z);
    this.camera.position.set(this.controls.target.x + r * Math.sin(polar) * Math.sin(az), this.controls.target.y + r * Math.cos(polar), this.controls.target.z + r * Math.sin(polar) * Math.cos(az));
  }
  zoom(factor: number): void {
    const off = this.camera.position.clone().sub(this.controls.target).multiplyScalar(factor);
    this.camera.position.copy(this.controls.target).add(off);
  }
  overview(): void {
    this.controls.target.copy(this.center);
    // A long street is seen from the front so all of it fits; a square town from its corner.
    if (this.wide) this.camera.position.set(this.center.x + this.extent * 0.08, this.center.y + this.extent * 0.3, this.center.z + this.extent * 0.92);
    else this.camera.position.set(this.center.x + this.extent * 0.42, this.center.y + this.extent * 0.4, this.center.z + this.extent * 0.55);
  }
  wholeProject(): void {
    this.controls.target.copy(this.center);
    this.camera.position.set(this.center.x + 0.01, this.center.y + this.extent * 1.5, this.center.z + 0.01);
  }

  private resize(): void {
    const w = Math.max(10, this.host.clientWidth);
    const h = Math.max(10, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    // Nothing to draw while the window is hidden or the town is on a tab that is not shown.
    if (document.hidden || this.host.clientWidth === 0) return;
    const now = performance.now();
    this.pulses = this.pulses.filter((p) => {
      const t = (now - p.start) / 900;
      if (t >= 1) {
        this.paint(p.floor);
        return false;
      }
      this.glow(p.floor, '#ffffff', 0.55 * (1 - t));
      return true;
    });
    for (const b of this.buildings.values()) {
      if (b.fire.visible) b.fire.children.forEach((c) => {
        const ph = (c.userData.phase as number) + now / 180;
        c.position.y = Math.abs(Math.sin(ph)) * 1.4;
        c.scale.setScalar(0.6 + Math.abs(Math.cos(ph)) * 0.8);
      });
    }
    for (const l of this.links) if (l.visible) l.packet.position.copy(l.curve.getPoint((now / 1700 + l.phase) % 1));
    this.city?.update(now, this.camera.position);
    for (const w of this.wires) w.packet.position.copy(w.curve.getPoint((now / 1300 + w.phase) % 1));
    const rect = this.host.getBoundingClientRect();
    if (this.hovered) {
      const v = this.hovered.mesh.getWorldPosition(new THREE.Vector3()).project(this.camera);
      this.tip.style.transform = `translate(${((v.x + 1) / 2) * rect.width}px, ${((1 - v.y) / 2) * rect.height}px) translate(14px, -130%)`;
    }
    this.placeLabels(rect, now);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.remove();
  }
}


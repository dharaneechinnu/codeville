/** A small isometric town for the welcome screen. Blocks rise one after another, the way a project's town is built. */

const TW = 44; // tile width
const TH = 22; // tile height
const BH = 16; // one storey
const OX = 200;
const OY = 40;
const P = (x: number, y: number, z: number): [number, number] => [OX + ((x - y) * TW) / 2, OY + ((x + y) * TH) / 2 - z * BH];
const pts = (...p: [number, number][]): string => p.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ');

// Layer colours of the town: screens, logic, tests, data, services.
const C = { fe: ['#1FA2D2', '#147AA0', '#0F5E7C'], be: ['#E8892B', '#B8661C', '#8E4D14'], te: ['#3BB36A', '#2A8A50', '#1F6A3D'], db: ['#8A5CFF', '#6A43CC', '#51339E'], sv: ['#E3C24D', '#B69632', '#8C7224'] };
type Layer = keyof typeof C;

// x, y on the grid, storeys, layer. Drawn back to front.
const BLOCKS: [number, number, number, Layer][] = [
  [0, 0, 2, 'fe'], [1, 0, 3, 'be'], [2, 0, 1, 'te'], [3, 0, 2, 'sv'],
  [0, 1, 1, 'te'], [1, 1, 4, 'be'], [2, 1, 2, 'fe'], [3, 1, 1, 'db'],
  [0, 2, 3, 'fe'], [1, 2, 1, 'sv'], [2, 2, 3, 'db'], [3, 2, 2, 'te'],
];

function Block({ x, y, h, layer, i }: { x: number; y: number; h: number; layer: Layer; i: number }): JSX.Element {
  const [top, left, right] = C[layer];
  const m = 0.14; // the lot's margin
  const a = P(x + m, y + m, h), b = P(x + 1 - m, y + m, h), c = P(x + 1 - m, y + 1 - m, h), d = P(x + m, y + 1 - m, h);
  const c0 = P(x + 1 - m, y + 1 - m, 0), d0 = P(x + m, y + 1 - m, 0), b0 = P(x + 1 - m, y + m, 0);
  const lit: JSX.Element[] = [];
  for (let s = 0; s < h; s++) {
    const w = P(x + 1 - m, y + 0.42, s + 0.62);
    lit.push(<rect key={s} x={w[0] - 1} y={w[1] - 3} width={4} height={5} className="mtwin" style={{ animationDelay: `${(i * 0.37 + s * 0.9) % 4}s` }} />);
  }
  return (
    <g className="mtb" style={{ animationDelay: `${0.15 + i * 0.09}s` }}>
      <polygon points={pts(d, c, c0, d0)} fill={left} />
      <polygon points={pts(c, b, b0, c0)} fill={right} />
      <polygon points={pts(a, b, c, d)} fill={top} />
      {lit}
    </g>
  );
}

export function MiniTown(): JSX.Element {
  const g = [P(-0.2, -0.2, 0), P(4.2, -0.2, 0), P(4.2, 3.2, 0), P(-0.2, 3.2, 0)];
  const g2 = [P(-0.2, 3.2, 0), P(4.2, 3.2, 0), P(4.2, 3.2, -0.5), P(-0.2, 3.2, -0.5)];
  const g3 = [P(4.2, -0.2, 0), P(4.2, 3.2, 0), P(4.2, 3.2, -0.5), P(4.2, -0.2, -0.5)];
  return (
    <svg className="minitown" viewBox="118 -6 186 140" aria-hidden="true">
      <polygon points={pts(...g2)} fill="#141C42" />
      <polygon points={pts(...g3)} fill="#10173A" />
      <polygon points={pts(...g)} fill="#1E2A5E" stroke="#34428A" strokeWidth="1" />
      {[...BLOCKS].sort((p, q) => p[0] + p[1] - (q[0] + q[1])).map(([x, y, h, l], i) => <Block key={i} x={x} y={y} h={h} layer={l} i={i} />)}
    </svg>
  );
}

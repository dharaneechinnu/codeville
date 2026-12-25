/** What the backend's /api/analyze returns. The backend (Django) is the source of truth for these shapes. */

export type Layer = 'frontend' | 'backend' | 'database' | 'tests';

export interface FileInfo {
  path: string;
  lines: number;
  ext: string;
  layer: Layer;
}

export interface Feature {
  id: string;
  name: string;
  /** A feature is part of the app; the database is its own building. */
  kind: 'feature' | 'database';
  /** A short path that names the feature, like `frontend/CartPage`. */
  path: string;
  files: FileInfo[];
  /** How many of its files are in each layer. */
  layers: Record<Layer, number>;
}

export interface Stack {
  frontend: string[];
  backend: string[];
  database: string[];
  services: string[];
  languages: string[];
}

export interface AnalysisStep {
  step: string;
  label: string;
  detail: string;
  ms: number;
}

export type LinkKind = 'calls' | 'imports' | 'stores' | 'uses' | 'tests';

/** One link between two buildings. A building is `<feature id>:<layer>`, the database is `database:database`, a service is `svc-<name>:backend`. */
export interface Connection {
  from: string;
  to: string;
  kind: LinkKind;
  weight: number;
}

/** One link between two single files (two blocks of the town). Both ends are file paths. */
export interface FileLink {
  from: string;
  to: string;
  kind: LinkKind;
}

/** One step of the user flow, with the files of this project that do it. */
export interface FlowStep {
  id: string;
  name: string;
  /** One plain sentence: what a user does at this step. */
  about: string;
  found: boolean;
  /** The file a user reaches first in this step, when the agent named one. It becomes the door of the house. */
  entry?: string;
  files: { path: string; layer: Layer }[];
  layers: Record<Layer, number>;
  /** The features these files belong to, the one with the most files first. */
  features: string[];
}

/** The kind of app this is (its template) and that template's user flow, mapped onto the code. */
export interface Flow {
  template: { id: string; name: string; examples: string[]; about: string };
  steps: FlowStep[];
  found: number;
  total: number;
  /** Who decided this: the connected agent after reading the code, or the app from file and folder names. */
  source?: 'agent' | 'names';
  /** The building style the agent chose, if it chose one. */
  style?: string | null;
  /** Parts of the project that are not a step of the flow. */
  others: { id: string; name: string; files: number }[];
}

/** A command the project itself uses to test, lint, type check or build, and the folder it runs in ('' for the project folder). */
export interface RunCommand {
  id: string;
  kind: 'test' | 'lint' | 'typecheck' | 'build';
  label: string;
  command: string;
  cwd: string;
}

/** One test case written in a test file. */
export interface TestCase {
  file: string;
  name: string;
  line: number;
  cwd: string;
}

export interface Analysis {
  name: string;
  /** The name the project gives itself, from its README or package file. */
  title: string;
  summary: string;
  root: string;
  kind: string;
  stackLine: string;
  stack: Stack;
  layers: Record<Layer, number>;
  features: Feature[];
  /** Missing when an older backend answers. */
  flow?: Flow;
  /** One plain line per file saying what it does, written by the agent. */
  notes?: Record<string, string>;
  connections: Connection[];
  /** Links between single files. Missing when an older backend answers. */
  fileLinks?: FileLink[];
  commands: RunCommand[];
  tests: TestCase[];
  totalFiles: number;
  truncated: boolean;
  steps: AnalysisStep[];
}

/** One agent's turn in a team run. */
export interface TeamStage {
  role: string;
  label: string;
  color: string;
  why: string;
  status: 'waiting' | 'working' | 'done' | 'failed' | 'stopped';
  note: string;
  file: string;
  changed: string[];
  putBack: string[];
  result: { status?: 'done' | 'fail'; needs?: string[]; severity?: 'none' | 'low' | 'medium' | 'high'; didNotRun?: string[]; checks?: string[] };
  outputId: string;
  added: string;
}

/** A request worked on by the team: the Lead's pick, each agent's turn, and the result. */
export interface TeamRun {
  id: string;
  root: string;
  request: string;
  state: 'picking' | 'pick' | 'running' | 'design' | 'security' | 'done' | 'stopped' | 'failed';
  pick: { role: string; why: string; locked: boolean }[];
  tasks: string[];
  plan: string;
  stages: TeamStage[];
  lead: TeamStage | null;
  changed: string[];
  summary: string;
  problem: { what: string; why: string[]; next: string } | null;
  commit: { hash?: string; branch?: string; files?: number; message?: string; error?: string; next?: string } | null;
  notes: string;
  started: number;
  /** The tests could not be run at all, so the work is done but not checked. */
  untested?: boolean;
  /** Who did the work: Claude Code, or the provider of the person's own key. */
  engine?: string;
  /** Codeville is running the project's own checks right now. */
  checking?: boolean;
  checks?: { kind: string; command: string; cwd: string; when: string; status: 'pass' | 'fail' | 'blocked'; what: string }[];
  /** Checks the change broke and the team could not fix. */
  unfixed?: string[];
  /** Lessons this run added to the project's skills. */
  learned?: string[];
  /** How the project was before the team changed anything; empty when that could not be kept. */
  checkpoint?: string;
}

/** Which parts of the app the admin has switched on. */
export interface Features {
  visualizer: boolean;
  testVisualizer: boolean;
  /** The other parts by name. One that is missing is on: an older server does not know it. */
  [part: string]: boolean | undefined;
}

/** What the server says about the person in front of the window. */
export interface Me {
  features: Features;
  /** False while the admin has paused Codeville; `message` says why. */
  open: boolean;
  message: string;
  by: '' | 'everybody' | 'you' | 'joined';
  name: string;
  how: 'owner' | 'key' | 'shared';
  mode: string;
  server: string;
  joined: { server: string; name: string; url: string; at: number; trouble: string } | null;
}

/** One way to run a project. */
export interface Target {
  id: string;
  kind: 'app' | 'phone' | 'program' | 'script' | 'test' | 'build';
  name: string;
  about: string;
  command: string;
  cwd: string;
}

/** Something that Codeville installs, step by step. */
export interface SetupJob {
  id: string;
  kind: string;
  title: string;
  state: 'working' | 'asking' | 'done' | 'failed' | 'stopped';
  steps: { id: string; title: string; state: 'wait' | 'run' | 'ok' | 'fail'; note: string; part: number | null }[];
  problem: { what: string; why: string[]; next: string } | null;
  ask: { kind: 'command' | 'person'; what: string; why: string; command: string; link?: string } | null;
  /** The AI that helps when a step fails, or nothing. */
  engine: string;
  helps: boolean;
  log: string[];
}

/** What a finished conversation left for the next one. */
export interface Kit {
  session: string;
  title: string;
  agent: string;
  last: number;
  made: number;
  by: string;
  working: boolean;
  stale: boolean;
  goal: string;
  changed: string[];
  checks: { command: string; ok: boolean; what: string }[];
  branch: string;
  summary: string;
  done: string[];
  next: string[];
  open: string[];
  decisions: string[];
  files: { path: string; why: string }[];
  memories: { text: string; kind: string }[];
  skill: { name: string; description: string; body: string; kept: boolean } | null;
  left: number;
}

/** An agent the person added to the team: one Markdown file, in the project or in their own folder. */
export interface OwnAgent {
  id: string;
  name: string;
  scope: 'project' | 'mine';
  label: string;
  color: string;
  /** When the Lead should call it. */
  description: string;
  body: string;
  may: 'read' | 'tests' | 'build' | 'code';
  /** The file did not say what it may do, so it may only read. */
  undecided: boolean;
  turn: 'before' | 'after';
  checks: boolean;
  sendsBack: boolean;
  always: boolean;
  /** Command lines it may start, exactly as they are. */
  commands: string[];
  /** The person at this computer allowed them. Until then the agent works without them. */
  commandsOk: boolean;
  /** Project skills it reads before it starts. */
  skills: string[];
  file: string;
}

/** One thing an agent is doing, or did: a chat turn, a team run, or a job such as writing skills. */
export interface AgentRun {
  id: string;
  kind: 'chat' | 'team' | 'skills' | 'agents';
  title: string;
  engine: string;
  root: string;
  state: 'working' | 'waiting' | 'done' | 'failed' | 'stopped';
  /** Which agent of the team works now. */
  who: string;
  /** The last thing it did. */
  now: string;
  /** What it waits for the person to decide. */
  need: string;
  detail: string;
  /** It ended because it wants to do something it needs an OK for. */
  asks: boolean;
  actions: number;
  files: string[];
  started: number;
  ended: number | null;
  outputId: string;
}

/** How loud a moment is told. app: in the window. desktop: also by the system. priority: urgent, and it stays until it is closed. */
export type NotifyLevel = 'off' | 'app' | 'desktop' | 'priority';

/** `update`: the team hands the work on. `always`: on the desktop also while the window is in front. */
export interface NotifySettings {
  needs: NotifyLevel;
  done: NotifyLevel;
  failed: NotifyLevel;
  update: NotifyLevel;
  always: boolean;
  sound: boolean;
}

export interface Activity {
  running: AgentRun[];
  recent: AgentRun[];
  notify: NotifySettings;
}

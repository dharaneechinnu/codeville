// Builds the extension for VS Code and Cursor: release/codeville-<version>.vsix
//   npm run extension            builds the window too
//   npm run extension -- --keep  uses the window that is already in dist/renderer
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ext = join(root, 'extension');
const node = (cwd, file, ...args) => execFileSync(process.execPath, [join(root, 'node_modules', file), ...args], { cwd, stdio: 'inherit' });

if (!process.argv.includes('--keep')) node(root, 'vite/bin/vite.js', 'build');
for (const d of ['dist', 'media', 'server']) rmSync(join(ext, d), { recursive: true, force: true });

const common = { bundle: true, sourcemap: false, minify: true, logLevel: 'warning' };
await build({ ...common, entryPoints: [join(ext, 'src/extension.ts')], outfile: join(ext, 'dist/extension.cjs'), platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'] });
await build({ ...common, entryPoints: [join(ext, 'src/page.ts'), join(ext, 'src/setup.ts')], outdir: join(ext, 'dist'), platform: 'browser', format: 'iife', target: 'chrome120' });

// The window. The hand tracking files belong to the visualizer, which an editor panel does not show, and VS Code has
// its own code editor and terminal.
cpSync(join(root, 'dist/renderer'), join(ext, 'media'), { recursive: true, filter: (f) => !relative(join(root, 'dist/renderer'), f).split(sep).some((d) => d === 'mediapipe' || d === 'editor') && !/vision_bundle/.test(basename(f)) });

// The server's source and the Claude Code plugin. Python and OpenCode are fetched when the person sets it up.
const skip = new Set(['.venv', '__pycache__', 'tests', 'python', 'opencode', '.pytest_cache', 'conftest.py', 'pytest.ini', 'node_modules']);
mkdirSync(join(ext, 'server'), { recursive: true });
for (const part of ['backend', 'plugin']) {
  cpSync(join(root, part), join(ext, 'server', part), { recursive: true, filter: (f) => f === join(root, part) || (!skip.has(basename(f)) && !/\.(sqlite3|pyc|log)$/.test(f)) });
}
cpSync(join(root, 'resources/opencode-LICENSE.txt'), join(ext, 'server/opencode-LICENSE.txt'));

const { version } = JSON.parse(readFileSync(join(ext, 'package.json'), 'utf8'));
mkdirSync(join(root, 'release'), { recursive: true });
node(ext, '@vscode/vsce/vsce', 'package', '--no-dependencies', '--skip-license', '--out', join(root, 'release', `codeville-${version}.vsix`));

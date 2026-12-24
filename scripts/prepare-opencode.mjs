// Fetches OpenCode (MIT) into build/opencode: the program that does the work when people use their own API key.
// The version and its checksums are fixed here, so a build always ships exactly the file that was tested.
//   node scripts/prepare-opencode.mjs         for this computer
//   node scripts/prepare-opencode.mjs --win   for the Windows installer
// To move to a newer version: change VERSION, copy the new checksums from `npm view opencode-<platform>@<version> dist.integrity`,
// and run a prompt with a key before releasing. backend/visualizer/keyagent.py depends on its flags and events.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.19.6';
// "baseline" builds also run on older processors without AVX2.
const SHA512 = {
  'windows-x64-baseline': 'oUE9xI2iSucbdg4agPyQZeEpR3Ma06I2cchvWi6tUujSFAiLj4WjkYfMSxNRjIwOkVhDQ3Sh840bweMzRTExNg==',
  'windows-arm64': 'vs0YKh09rQyDcr5bro3WL3MewGVT5EuPr990RtJFMk7o1fmUeGHAMlpMn42m50GsQpBEjRhG6JWbP5QEp7Mpvw==',
  'linux-x64-baseline': '514i1cj8ZGcgQKXg3EqAe2YVV5ID7EK3u6LuIqsSPhpVnWDwWjiJejYzhOWHbRMYpfbVbt6DHabs9BUbwHn7zg==',
  'linux-arm64': 'WnlZe6BgxKMeauniWrfiKNSq2tkz4FGwAdsBMeN5WPwsxURVu6Qm2eQuv1SvmJYGEmNKxyVfX3m1worvcP+c9Q==',
  'darwin-arm64': 'GZjEsOTlr/e8fUF+lsFtTJGNIyHfUZcN9+iN6uXAbsH6t1PJABZrWE+5Lu2raX7g/EUXXCCB9NJ9L0AyMcWkKA==',
  'darwin-x64-baseline': 'UkAI+p9HgDEnAlCOBLTAIqN4gW2+7yBEJxlNeioI1393n9RuMpJlHcOscvJG6yZn+wRRaFlSN2ct4sSLHGMhBQ==',
};

const os = process.argv.includes('--win') || process.platform === 'win32' ? 'windows' : process.platform;
const arch = process.argv.includes('--win') ? 'x64' : process.arch;
const platform = `${os}-${arch}${arch === 'x64' ? '-baseline' : ''}`;
if (!SHA512[platform]) throw new Error(`There is no OpenCode build for ${platform}`);

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(app, 'build', 'opencode');
const exe = os === 'windows' ? 'opencode.exe' : 'opencode';
const stamp = join(out, 'VERSION');
const want = `${VERSION} ${platform}`;

if (existsSync(join(out, exe)) && existsSync(stamp) && readFileSync(stamp, 'utf8') === want) {
  console.log('build/opencode is ready');
  process.exit(0);
}

const name = `opencode-${platform}`;
const url = `https://registry.npmjs.org/${name}/-/${name}-${VERSION}.tgz`;
console.log(`Downloading ${url}`);
const res = await fetch(url);
if (!res.ok) throw new Error(`Could not download OpenCode: ${res.status}`);
const data = Buffer.from(await res.arrayBuffer());
if (createHash('sha512').update(data).digest('base64') !== SHA512[platform]) throw new Error('The OpenCode download does not match its checksum. Nothing was installed.');

mkdirSync(join(app, 'build'), { recursive: true });
const tmp = mkdtempSync(join(app, 'build', 'opencode-tmp-'));
try {
  writeFileSync(join(tmp, 'package.tgz'), data);
  // Windows has its own tar; the one Git Bash puts first on PATH reads "C:" as another computer.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xzf', 'package.tgz'], { cwd: tmp, stdio: 'inherit' });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyFileSync(join(tmp, 'package', 'bin', exe), join(out, exe));
  if (os !== 'windows') chmodSync(join(out, exe), 0o755);
  copyFileSync(join(app, 'resources', 'opencode-LICENSE.txt'), join(out, 'LICENSE.txt'));
  writeFileSync(stamp, want);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`Ready: ${out} (OpenCode ${want})`);

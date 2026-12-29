// Stage the niu-core binary (and Windows Chrono runtime DLLs) for the
// CURRENT platform into shell/resources/core/, where electron-builder
// picks it up as extraResources. Run before every dist target so the
// shipped core always matches the host platform being packaged.
import { existsSync, mkdirSync, copyFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const shellDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const engineRoot = join(shellDir, '..');
const ext = process.platform === 'win32' ? '.exe' : '';
const name = `niu-core${ext}`;
const triple =
  process.platform === 'win32'
    ? 'x86_64-pc-windows-msvc'
    : process.platform === 'darwin'
      ? process.arch === 'arm64'
        ? 'aarch64-apple-darwin'
        : 'x86_64-apple-darwin'
      : 'x86_64-unknown-linux-gnu';

const candidates = [
  process.env.NIU_CORE_PATH,
  join(engineRoot, 'target', triple, 'release', name),
  join(engineRoot, 'target', 'release', name),
  join(engineRoot, 'target', triple, 'debug', name),
  join(engineRoot, 'target', 'debug', name),
].filter(Boolean);

const src = candidates.find((p) => existsSync(p));
if (!src) {
  console.error(`stage-core: no ${name} found. Looked in:\n  ${candidates.join('\n  ')}`);
  console.error('Build the core for this platform first (see tools/build_release_core.ps1 on Windows).');
  process.exit(1);
}

const destDir = join(shellDir, 'resources', 'core');
mkdirSync(destDir, { recursive: true });
copyFileSync(src, join(destDir, name));
console.log(`staged core: ${src} -> ${join(destDir, name)}`);

if (process.platform === 'win32') {
  const rt = join(engineRoot, 'build', 'chrono-runtime');
  if (existsSync(rt)) {
    const skipDll = /^(cublas|cusparse|nvrtc|nvJitLink)/i;
    for (const f of readdirSync(rt)) {
      if (f.endsWith('.dll') && !skipDll.test(f)) copyFileSync(join(rt, f), join(destDir, f));
    }
    console.log('staged Chrono runtime DLLs from build/chrono-runtime');
  }
}

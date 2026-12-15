import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'clion/build/backend');
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(root, 'clion/adapter/host.ts')],
  bundle: true,
  outfile: path.join(output, 'host.cjs'),
  alias: { vscode: path.join(root, 'clion/adapter/vscode.ts') },
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: false,
  minify: process.argv.includes('--production'),
  logLevel: 'info'
});
copyFileSync(path.join(root, 'clion/adapter/bridge.js'), path.join(output, 'bridge.js'));
if (process.argv.includes('--no-runtime')) {
  console.log('CLion backend prepared without a packaged runtime.');
  process.exit(0);
}
if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('当前打包脚本生成 Windows x64 CLion 安装包，请在 Windows x64 上执行。');
}
const runtime = path.join(root, 'clion/runtime/win-x64');
mkdirSync(runtime, { recursive: true });
copyFileSync(process.execPath, path.join(runtime, 'node.exe'));
console.log(`CLion backend and private Node runtime prepared: ${process.version}`);

import * as esbuild from 'esbuild';
import { mkdirSync, readdirSync } from 'node:fs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: !production,
  minify: production,
  logLevel: 'info'
};

if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  await esbuild.build(options);
}

mkdirSync('out/tests', { recursive: true });
const tests = readdirSync('tests').filter(file => file.endsWith('.test.ts')).map(file => `tests/${file}`);
if (tests.length > 0) {
  await esbuild.build({
    entryPoints: tests,
    outdir: 'out/tests',
    bundle: true,
    external: ['vscode'],
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    sourcemap: true,
    logLevel: 'silent'
  });
}

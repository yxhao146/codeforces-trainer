import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const gradle = path.join(root, 'clion', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const gradleArguments = ['buildPlugin', `-PtrainerVersion=${pkg.version}`, '--no-daemon'];
if (process.env.CLION_SDK_PATH) gradleArguments.push(`-PclionSdkPath=${process.env.CLION_SDK_PATH}`);
const windows = process.platform === 'win32';
const executable = windows ? (process.env.ComSpec || 'cmd.exe') : gradle;
const executableArguments = windows ? ['/d', '/s', '/c', gradle, ...gradleArguments] : gradleArguments;
const result = spawnSync(executable, executableArguments, {
  cwd: path.join(root, 'clion'), stdio: 'inherit', shell: false, env: process.env
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const name = `codeforces-trainer-clion-${pkg.version}.zip`;
const outputDirectory = path.join(root, 'release/packages');
mkdirSync(outputDirectory, { recursive: true });
const output = path.join(outputDirectory, name);
copyFileSync(path.join(root, 'clion/build/distributions', name), output);
console.log(`CLion package: ${path.relative(root, output)}`);

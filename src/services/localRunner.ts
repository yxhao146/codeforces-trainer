import * as cheerio from 'cheerio';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalRunResult, LocalSample } from '../types';

function preText(element: cheerio.Cheerio<any>, $: cheerio.CheerioAPI): string {
  const pre = element.find('pre').first();
  if (!pre.length) return element.text().trim();
  const clone = pre.clone();
  clone.find('br').replaceWith('\n');
  clone.find('.test-example-line').prepend('\n');
  return clone.text().replace(/^\n+|\n+$/g, '');
}

export function extractSamples(html: string): LocalSample[] {
  const $ = cheerio.load(`<div id="samples-root">${html}</div>`);
  const samples: LocalSample[] = [];
  $('#samples-root .sample-test').each((_, node) => {
    const test = $(node);
    const inputs = test.children('.input');
    const outputs = test.children('.output');
    const count = Math.max(inputs.length, outputs.length);
    for (let index = 0; index < count; index++) {
      samples.push({ input: preText(inputs.eq(index), $), output: preText(outputs.eq(index), $) });
    }
  });
  return samples;
}

export function normalizeProgramOutput(value: string): string {
  return value.replace(/\r\n/g, '\n').split('\n').map(line => line.trim().replace(/[ \t]+/g, ' ')).filter((line, index, lines) => line || index < lines.length - 1).join('\n').trim();
}

interface Command { command: string; args: string[] }

export function describeProcessExit(code: number | null): string {
  if (code === null) return '进程退出码 未知';
  const unsigned = code >>> 0;
  const hex = `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
  if (unsigned === 0xC0000135) return `程序依赖的运行库缺失，尚未开始执行（退出码 ${code}，${hex}）。请检查编译器及其运行库安装。`;
  if (unsigned === 0xC0000139) return `程序依赖的运行库版本冲突，尚未开始执行（退出码 ${code}，${hex}）。请使用匹配的编译器与运行库。`;
  return `进程退出码 ${code}（${hex}）`;
}

export interface RunnerOptions {
  language: string;
  source: string;
  samples: LocalSample[];
  timeoutMs?: number;
  outputLimit?: number;
  commands?: Partial<Record<'cpp' | 'python' | 'pypy' | 'javac' | 'java', string>>;
  spawnImpl?: typeof spawn;
}

async function execute(command: Command, input: string, timeoutMs: number, outputLimit: number, spawnImpl: typeof spawn): Promise<{ actual: string; error: string; timedOut: boolean; durationMs: number }> {
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawnImpl(command.command, command.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '', timedOut = false, settled = false;
    const finish = (error = '') => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ actual: stdout, error: error || stderr.trim(), timedOut, durationMs: Date.now() - started });
    };
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', chunk => {
      stdout += String(chunk);
      if (stdout.length > outputLimit) { stdout = stdout.slice(0, outputLimit); child.kill(); finish('输出超过限制，进程已终止。'); }
    });
    child.stderr.on('data', chunk => {
      stderr += String(chunk);
      if (stderr.length > outputLimit) { stderr = stderr.slice(0, outputLimit); child.kill(); }
    });
    child.on('error', error => finish(error.message));
    child.on('close', code => finish(code === 0 || timedOut ? '' : describeProcessExit(code)));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

export async function runLocalSamples(options: RunnerOptions): Promise<LocalRunResult[]> {
  if (!options.source.trim()) throw new Error('右侧代码为空，无法运行样例。');
  if (!options.samples.length) throw new Error('当前题面没有可运行的样例。');
  const timeoutMs = options.timeoutMs ?? 5000;
  const outputLimit = options.outputLimit ?? 1_000_000;
  const spawnImpl = options.spawnImpl ?? spawn;
  const directory = await mkdtemp(join(tmpdir(), 'cf-trainer-'));
  try {
    let compile: Command | undefined;
    let run: Command;
    const custom = options.commands ?? {};
    if (options.language === '73' || options.language === '65') {
      const extension = 'py';
      const file = join(directory, `main.${extension}`);
      await writeFile(file, options.source, 'utf8');
      run = { command: options.language === '65' ? custom.pypy || 'pypy3' : custom.python || 'python', args: [file] };
    } else if (options.language === '87') {
      const file = join(directory, 'Main.java');
      await writeFile(file, options.source, 'utf8');
      compile = { command: custom.javac || 'javac', args: [file] };
      run = { command: custom.java || 'java', args: ['-cp', directory, 'Main'] };
    } else {
      const file = join(directory, 'main.cpp');
      const executable = join(directory, process.platform === 'win32' ? 'main.exe' : 'main');
      await writeFile(file, options.source, 'utf8');
      const platformFlags = process.platform === 'win32' ? ['-static'] : [];
      compile = { command: custom.cpp || 'g++', args: ['-std=c++17', '-O2', ...platformFlags, file, '-o', executable] };
      run = { command: executable, args: [] };
    }
    if (compile) {
      const built = await execute(compile, '', Math.max(timeoutMs, 20000), outputLimit, spawnImpl);
      if (built.error || built.timedOut) throw new Error(`编译失败：${built.timedOut ? '编译超时' : built.error}`);
    }
    const results: LocalRunResult[] = [];
    for (let index = 0; index < options.samples.length; index++) {
      const sample = options.samples[index]!;
      const result = await execute(run, sample.input, timeoutMs, outputLimit, spawnImpl);
      const wrong = !result.error && !result.timedOut && normalizeProgramOutput(result.actual) !== normalizeProgramOutput(sample.output);
      results.push({
        index: index + 1,
        status: result.timedOut ? 'timeout' : result.error ? 'error' : wrong ? 'wrong' : 'passed',
        input: sample.input, expected: sample.output, actual: result.actual,
        error: result.timedOut ? `超过 ${timeoutMs} ms，进程已终止` : wrong ? '输出与样例不一致' : result.error,
        durationMs: result.durationMs
      });
    }
    return results;
  } finally { await rm(directory, { recursive: true, force: true }); }
}

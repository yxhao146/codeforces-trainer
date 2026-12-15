import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describeProcessExit, extractSamples, normalizeProgramOutput, runLocalSamples } from '../src/services/localRunner';
const html = '<div class="sample-test"><div class="input"><pre>1<br>2</pre></div><div class="output"><pre>3</pre></div></div><div class="sample-test"><div class="input"><pre>4</pre></div><div class="output"><pre>4</pre></div></div>';
test('提取多组样例并保留输入换行', () => { const samples = extractSamples(html); assert.equal(samples.length, 2); assert.equal(samples[0]?.input, '1\n2'); assert.equal(samples[0]?.output, '3'); });
test('新版 test-example-line 样例逐行提取', () => {
  const modernHtml = '<div class="sample-test"><div class="input"><pre><div class="test-example-line">5</div><div class="test-example-line">2</div><div class="test-example-line">3</div><div class="test-example-line">4</div><div class="test-example-line">5</div><div class="test-example-line">8</div></pre></div><div class="output"><pre><div class="test-example-line">YES</div><div class="test-example-line">NO</div><div class="test-example-line">YES</div><div class="test-example-line">NO</div><div class="test-example-line">NO</div></pre></div></div>';
  assert.deepEqual(extractSamples(modernHtml), [{ input: '5\n2\n3\n4\n5\n8', output: 'YES\nNO\nYES\nNO\nNO' }]);
});
test('原始文本换行与 br 格式保持兼容', () => {
  const legacyHtml = '<div class="sample-test"><div class="input"><pre>2\n7\n8\n</pre></div><div class="output"><pre>YES<br>NO<br></pre></div></div>';
  assert.deepEqual(extractSamples(legacyHtml), [{ input: '2\n7\n8', output: 'YES\nNO' }]);
});
test('输出比较忽略行尾与首尾空白', () => { assert.equal(normalizeProgramOutput(' 3  \r\n'), normalizeProgramOutput('3\n')); });
test('Python 本地运行真实执行全部样例', async () => {
  const samples = extractSamples(html);
  const results = await runLocalSamples({ language: '73', source: 'import sys\ns=sys.stdin.read().split()\nprint(sum(map(int,s)) if len(s)>1 else s[0])', samples, commands: { python: 'python' }, timeoutMs: 5000 });
  assert.deepEqual(results.map(result => result.status), ['passed', 'passed']);
});
test('空代码和无样例在启动进程前拒绝', async () => {
  await assert.rejects(runLocalSamples({ language: '73', source: '', samples: extractSamples(html) }), /为空/);
  await assert.rejects(runLocalSamples({ language: '73', source: 'print(1)', samples: [] }), /没有可运行/);
});
test('Windows C++ 使用静态链接，避免临时程序依赖外部 MinGW DLL', async () => {
  const calls: Array<{ command: string; args: string[] }> = [];
  let runCount = 0;
  const spawnImpl = ((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new EventEmitter() as any;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = { on() {}, end() { queueMicrotask(() => {
      if (runCount > 0) child.stdout.emit('data', runCount === 1 ? '3\n' : '4\n');
      child.emit('close', 0);
    }); } };
    child.kill = () => true;
    if (command === 'g++') runCount = 0; else runCount++;
    return child;
  }) as any;
  const results = await runLocalSamples({ language: '54', source: 'int main() {}', samples: extractSamples(html), spawnImpl });
  assert.deepEqual(results.map(result => result.status), ['passed', 'passed']);
  assert.equal(calls[0]?.args.includes('-static'), process.platform === 'win32');
});
test('Windows 启动退出码给出运行库诊断', () => {
  assert.match(describeProcessExit(3221225785), /0xC0000139/);
  assert.match(describeProcessExit(-1073741511), /版本冲突/);
  assert.match(describeProcessExit(3221225781), /0xC0000135/);
  assert.match(describeProcessExit(3221225781), /运行库缺失/);
});
test('使用真实 GCC 编译并运行 C++ 样例', { skip: !process.env.CF_TRAINER_TEST_GXX }, async () => {
  const results = await runLocalSamples({
    language: '54', source: '#include <bits/stdc++.h>\nusing namespace std;int main(){int a,b;if(cin>>a){if(cin>>b)cout<<a+b;else cout<<a;}}', samples: extractSamples(html),
    commands: { cpp: process.env.CF_TRAINER_TEST_GXX }, timeoutMs: 5000
  });
  assert.deepEqual(results.map(result => result.status), ['passed', 'passed']);
});

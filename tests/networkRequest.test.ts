import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { fetchWithRetry, retryDelayMs } from '../src/services/networkRequest';

const immediate = async () => undefined;

test('网络错误按指数退避重试并最终返回成功', async () => {
  let calls = 0;
  const delays: number[] = [];
  const response = await fetchWithRetry('https://codeforces.com/api/user.info', {}, {
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) throw new Error('temporary disconnect');
      return new Response('{"status":"OK","result":[]}');
    },
    sleep: async milliseconds => { delays.push(milliseconds); }, attempts: 3
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [500, 1000]);
});

test('429 和 503 遵循 Retry-After，普通客户端错误不重试', async () => {
  let calls = 0;
  const delays: number[] = [];
  const response = await fetchWithRetry('https://codeforces.com/api/user.status', {}, {
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? new Response('busy', { status: 503, headers: { 'Retry-After': '2' } })
        : new Response('{"status":"OK","result":[]}');
    },
    sleep: async milliseconds => { delays.push(milliseconds); }
  });
  assert.equal(response.status, 200);
  assert.deepEqual(delays, [2000]);
  assert.equal(retryDelayMs(0, '60'), 30_000);

  let clientCalls = 0;
  const clientResponse = await fetchWithRetry('https://codeforces.com/api/user.info', {}, {
    fetchImpl: async () => { clientCalls += 1; return new Response('bad request', { status: 400 }); }, sleep: immediate
  });
  assert.equal(clientResponse.status, 400);
  assert.equal(clientCalls, 1);
});

test('提交 POST 遇到网络错误或 503 均不自动重发', async () => {
  let calls = 0;
  const response = await fetchWithRetry('https://codeforces.com/problemset/submit', { method: 'POST', body: 'source=secret' }, {
    fetchImpl: async () => { calls += 1; return new Response('busy', { status: 503 }); }, sleep: immediate
  });
  assert.equal(response.status, 503);
  assert.equal(calls, 1);

  await assert.rejects(fetchWithRetry('https://codeforces.com/problemset/submit', { method: 'POST' }, {
    fetchImpl: async () => { calls += 1; throw new Error('disconnect'); }, sleep: immediate
  }), /disconnect/);
  assert.equal(calls, 2);
});

test('自定义代理通过 CONNECT 隧道接管 Codeforces 请求', async t => {
  let requestedUrl = '';
  let tunnelEstablished = false;
  const sockets = new Set<import('node:stream').Duplex>();
  const target = http.createServer((request, response) => {
    requestedUrl = request.url ?? '';
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end('{"status":"OK","result":[]}');
  });
  await new Promise<void>(resolve => target.listen(0, '127.0.0.1', resolve));
  const targetAddress = target.address();
  assert.ok(targetAddress && typeof targetAddress === 'object');
  const proxy = http.createServer();
  proxy.on('connect', (request, client, head) => {
    tunnelEstablished = true;
    const upstream = net.connect(targetAddress.port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client); client.pipe(upstream);
    });
    sockets.add(client); sockets.add(upstream);
    upstream.on('error', () => client.destroy()); client.on('error', () => upstream.destroy());
  });
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const proxyAddress = proxy.address();
  assert.ok(proxyAddress && typeof proxyAddress === 'object');
  const proxyUrl = `http://127.0.0.1:${proxyAddress.port}`;
  const vscode = {
    workspace: {
      getConfiguration: (section: string) => ({
        get: (key: string, fallback: unknown) => section === 'codeforcesTrainer' && key === 'network.proxy' ? proxyUrl : fallback
      })
    }
  };
  const nodeModule = require('node:module') as { _load: (request: string, parent: unknown, main: boolean) => unknown };
  const originalLoad = nodeModule._load;
  nodeModule._load = function(name, parent, main) { return name === 'vscode' ? vscode : originalLoad.call(this, name, parent, main); };
  let network: typeof import('../src/services/codeforcesFetch');
  try { network = require('../src/services/codeforcesFetch') as typeof import('../src/services/codeforcesFetch'); }
  finally { nodeModule._load = originalLoad; }
  t.after(async () => {
    await network.closeCodeforcesFetchAgents();
    sockets.forEach(socket => socket.destroy());
    target.closeAllConnections(); proxy.closeAllConnections();
    target.close(); proxy.close();
  });
  const response = await network.codeforcesFetch(`http://127.0.0.1:${targetAddress.port}/api/user.info?handles=test`, { signal: AbortSignal.timeout(5000) });
  await response.text();
  assert.equal(response.status, 200);
  assert.equal(tunnelEstablished, true);
  assert.equal(requestedUrl, '/api/user.info?handles=test');
});

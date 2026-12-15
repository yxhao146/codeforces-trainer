import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const storage = mkdtempSync(path.join(tmpdir(), 'codeforces-clion-smoke-'));
const ideToken = 'smoke-ide-token';
const uiToken = 'smoke-ui-token';
const panelEvents = [];
const secrets = new Map();
let child;
let ide;

function json(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

async function requestBody(request) {
  let text = '';
  for await (const chunk of request) text += chunk;
  return text ? JSON.parse(text) : {};
}

function waitFor(check, description, timeout = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      const value = check();
      if (value) { clearInterval(timer); resolve(value); }
      else if (Date.now() - started > timeout) { clearInterval(timer); reject(new Error(`Timeout: ${description}`)); }
    }, 25);
  });
}

try {
  ide = createServer(async (request, response) => {
    try {
      if (request.headers.authorization !== `Bearer ${ideToken}`) return json(response, { error: 'Forbidden' }, 403);
      const body = await requestBody(request);
      switch (request.url) {
        case '/panel': panelEvents.push(body); return json(response, { ok: true });
        case '/theme': return json(response, { ok: true, dark: true, colors: { 'editor-background': '#112233' } });
        case '/dialog': return json(response, { ok: true, value: body.kind === 'input' ? 'smoke_user' : undefined, selection: body.actions?.[0], index: 0, paths: [] });
        case '/notify': return json(response, { ok: true });
        case '/secret/get': return json(response, { ok: true, value: secrets.get(body.key) });
        case '/secret/store': secrets.set(body.key, body.value); return json(response, { ok: true });
        case '/secret/delete': secrets.delete(body.key); return json(response, { ok: true });
        case '/external': return json(response, { ok: true });
        case '/clipboard/write': return json(response, { ok: true });
        case '/clipboard/read': return json(response, { ok: true, value: '' });
        default: return json(response, { ok: true });
      }
    } catch (error) { json(response, { ok: false, error: String(error) }, 500); }
  });
  await new Promise(resolve => ide.listen(0, '127.0.0.1', resolve));
  const idePort = ide.address().port;
  child = spawn(process.execPath, [
    path.join(root, 'clion/build/backend/host.cjs'), '--storage', storage,
    '--extension', root, '--ide-port', String(idePort), '--ide-token', ideToken, '--ui-token', uiToken
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  await waitFor(() => output.includes('CODEFORCES_TRAINER_READY'), output || 'backend ready');
  const readyLine = output.split(/\r?\n/).find(line => line.startsWith('CODEFORCES_TRAINER_READY '));
  const ready = JSON.parse(readyLine.slice('CODEFORCES_TRAINER_READY '.length));
  await waitFor(() => panelEvents.some(item => item.panel?.type === 'codeforcesTrainer.dashboard' && item.panel.revision > 0), 'dashboard rendered');
  const page = await fetch(`${ready.url}/panel/dashboard?token=${uiToken}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Codeforces Trainer/);
  assert.match(html, /bridge\.js/);
  assert.match(html, /theme\.css/);
  assert.match(html, new RegExp(`connect-src ${ready.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(html, new RegExp(`ws://127\\.0\\.0\\.1:${ready.port}`));
  const theme = await (await fetch(`${ready.url}/theme.css?token=${uiToken}`)).text();
  assert.match(theme, /--vscode-editor-background:#112233/);
  assert.equal((await fetch(`${ready.url}/panel/dashboard`)).status, 403);

  const socket = new WebSocket(`ws://127.0.0.1:${ready.port}/ws?token=${uiToken}&panel=dashboard`);
  const messages = [];
  socket.on('message', data => messages.push(JSON.parse(String(data))));
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  socket.send(JSON.stringify({ message: { type: 'command', command: 'setHandle' } }));
  await waitFor(() => messages.some(item => item.type === 'commandFinished' && item.command === 'setHandle'), 'setHandle command');
  const configuration = JSON.parse(readFileSync(path.join(storage, 'configuration.json'), 'utf8'));
  assert.equal(configuration.codeforcesTrainer?.handle, undefined);
  assert.equal(configuration['codeforcesTrainer.handle'], 'smoke_user');
  const configResponse = await fetch(`${ready.url}/config?token=${uiToken}`);
  assert.equal((await configResponse.json()).values['codeforcesTrainer.handle'], 'smoke_user');
  socket.close();
  await fetch(`${ready.url}/shutdown?token=${uiToken}`, { method: 'POST' });
  await waitFor(() => child.exitCode !== null || child.signalCode !== null, 'backend shutdown', 5000);
  console.log('CLion adapter smoke test passed: panel, authentication, theme, WebSocket command and persistent settings.');
} finally {
  if (child && child.exitCode === null && child.signalCode === null) child.kill();
  if (ide) await new Promise(resolve => ide.close(resolve));
  rmSync(storage, { recursive: true, force: true });
}

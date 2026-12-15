import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { activate, deactivate } from '../../src/extension';
import packageJson from '../../package.json';
import { setIdeRuntime } from './runtime';
import {
  commands, createExtensionContext, EventEmitter, panels, synchronizeDocument, textDocuments
} from './vscode';
import type { DocumentSnapshot } from './runtime';

interface Arguments {
  storageDir: string;
  extensionRoot: string;
  idePort: number;
  ideToken: string;
  uiToken: string;
}

function argumentsFromProcess(): Arguments {
  const values = new Map<string, string>();
  for (let index = 2; index < process.argv.length; index += 2) {
    values.set(process.argv[index]!, process.argv[index + 1] ?? '');
  }
  const storageDir = values.get('--storage');
  const extensionRoot = values.get('--extension');
  const idePort = Number(values.get('--ide-port'));
  const ideToken = values.get('--ide-token');
  if (!storageDir || !extensionRoot || !Number.isInteger(idePort) || !ideToken) {
    throw new Error('缺少 CLion 适配层启动参数。');
  }
  return {
    storageDir: resolve(storageDir), extensionRoot: resolve(extensionRoot), idePort, ideToken,
    uiToken: values.get('--ui-token') || randomBytes(24).toString('hex')
  };
}

const args = argumentsFromProcess();
mkdirSync(args.storageDir, { recursive: true });
mkdirSync(resolve(args.storageDir, 'cache'), { recursive: true });
const configurationFile = resolve(args.storageDir, 'configuration.json');
let configuration: Record<string, unknown> = {};
try { configuration = JSON.parse(readFileSync(configurationFile, 'utf8')); }
catch { configuration = {}; }


async function saveConfiguration(key: string, value: unknown): Promise<void> {
  if (value === undefined) delete configuration[key];
  else configuration[key] = value;
  const temporary = `${configurationFile}.tmp`;
  writeFileSync(temporary, JSON.stringify(configuration, null, 2), 'utf8');
  renameSync(temporary, configurationFile);
  configurationEmitter.fire({
    affectsConfiguration: (section: string) => key === section || key.startsWith(`${section}.`) || section.startsWith(`${key}.`)
  });
}

const configurationEmitter = new EventEmitter<{ affectsConfiguration: (section: string) => boolean }>();
let baseUrl = '';
let panelEventQueue: Promise<void> = Promise.resolve();

async function ideRequest<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${args.idePort}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${args.ideToken}` },
    body: JSON.stringify(body), signal: AbortSignal.timeout(130_000)
  });
  const text = await response.text();
  let result: any = {};
  try { result = text ? JSON.parse(text) : {}; }
  catch { throw new Error(`CLion 返回了无效响应（HTTP ${response.status}）。`); }
  if (!response.ok || result.ok === false) throw new Error(String(result.error || `CLion 请求失败（HTTP ${response.status}）。`));
  return result as T;
}

const runtime = {
  extensionRoot: args.extensionRoot,
  storageDir: args.storageDir,
  get baseUrl() { return baseUrl; },
  uiToken: args.uiToken,
  activeDocumentUri: '',
  configuration,
  configurationEmitter,
  saveConfiguration,
  ideRequest,
  panelChanged(panel: unknown, event: 'created' | 'updated' | 'revealed' | 'disposed'): void {
    panelEventQueue = panelEventQueue
      .then(() => ideRequest('/panel', { event, panel }))
      .then(() => undefined)
      .catch(error => console.error(`CLion panel event failed: ${error.message}`));
  }
};
setIdeRuntime(runtime);

function authenticated(request: IncomingMessage, url: URL): boolean {
  return url.searchParams.get('token') === args.uiToken || request.headers.authorization === `Bearer ${args.uiToken}`;
}

async function body(request: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 16 * 1024 * 1024) throw new Error('请求内容过大。');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function send(response: ServerResponse, status: number, value: unknown, contentType = 'application/json; charset=utf-8'): void {
  const data = contentType.startsWith('application/json') ? JSON.stringify(value) : String(value);
  response.writeHead(status, {
    'content-type': contentType, 'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer'
  });
  response.end(data);
}

const defaultTheme: Record<string, string> = {
  'editor-background': '#1e1f22', foreground: '#dfe1e5', 'sideBar-background': '#242628',
  'editorWidget-background': '#2b2d30', 'panel-border': '#393b40', descriptionForeground: '#9da0a8',
  'button-background': '#3574f0', 'button-foreground': '#ffffff', 'button-hoverBackground': '#4682fa',
  'button-secondaryBackground': '#2b2d30', 'button-secondaryForeground': '#dfe1e5',
  'button-secondaryHoverBackground': '#393b40', 'textLink-foreground': '#6b9bfa',
  'toolbar-hoverBackground': '#313338', 'charts-orange': '#d99a45', 'charts-green': '#57965c',
  'charts-red': '#e55765', 'charts-purple': '#a571e6', 'textCodeBlock-background': '#2b2d30',
  'input-background': '#1e1f22', 'input-foreground': '#dfe1e5', 'input-placeholderForeground': '#777b84',
  'focusBorder': '#3574f0', 'badge-background': '#393b40', 'badge-foreground': '#dfe1e5',
  'errorForeground': '#f75464', 'editorWarning-foreground': '#d99a45', 'progressBar-background': '#393b40',
  'font-family': 'Inter, "Segoe UI", sans-serif', 'editor-font-family': '"JetBrains Mono", Consolas, monospace'
};
let themeCss = '';
let themeLoadedAt = 0;
async function bridgeAssets(html: string): Promise<string> {
  if (!themeCss || Date.now() - themeLoadedAt > 60_000) {
    try {
      const theme = await ideRequest<{ colors?: Record<string, string>; dark?: boolean }>('/theme', {});
      const colors = { ...defaultTheme, ...theme.colors };
      themeCss = `:root{color-scheme:${theme.dark === false ? 'light' : 'dark'};${Object.entries(colors).map(([key, value]) => `--vscode-${key}:${value};`).join('')}}`;
    } catch {
      themeCss = `:root{color-scheme:dark;${Object.entries(defaultTheme).map(([key, value]) => `--vscode-${key}:${value};`).join('')}}`;
    }
    themeLoadedAt = Date.now();
  }
  const nonce = html.match(/<script[^>]*\snonce="([^"]+)"/i)?.[1];
  const bridge = `<link rel="stylesheet" href="${baseUrl}/theme.css?token=${encodeURIComponent(args.uiToken)}"><script${nonce ? ` nonce="${nonce}"` : ''} src="${baseUrl}/bridge.js?token=${encodeURIComponent(args.uiToken)}"></script>`;
  const withAssets = html.includes('</head>') ? html.replace('</head>', `${bridge}</head>`) : `${bridge}${html}`;
  return withAssets.replace(/connect-src\s+([^;]+)/, `connect-src $1 ${baseUrl.replace(/^http:/, 'ws:')}`);
}

const contentTypes: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2'
};

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (!authenticated(request, url)) { send(response, 403, { ok: false, error: 'Forbidden' }); return; }
  if (url.pathname === '/health') {
    send(response, 200, { ok: true, version: packageJson.version, panels: panels.size });
    return;
  }
  if (url.pathname === '/bridge.js') {
    send(response, 200, readFileSync(resolve(__dirname, 'bridge.js'), 'utf8'), 'text/javascript; charset=utf-8');
    return;
  }
  if (url.pathname === '/theme.css') {
    send(response, 200, themeCss, 'text/css; charset=utf-8');
    return;
  }
  if (url.pathname.startsWith('/resource/')) {
    const relative = decodeURIComponent(url.pathname.slice('/resource/'.length));
    const root = resolve(args.extensionRoot);
    const file = resolve(root, relative);
    if (file !== root && !file.startsWith(`${root}${sep}`)) { send(response, 403, { ok: false, error: 'Forbidden' }); return; }
    try {
      const data = readFileSync(file);
      response.writeHead(200, { 'content-type': contentTypes[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      response.end(data);
    } catch { send(response, 404, { ok: false, error: 'Not found' }); }
    return;
  }
  const panelMatch = url.pathname.match(/^\/panel\/([^/]+)(?:\/(activate|dispose))?$/);
  if (panelMatch) {
    const panel = panels.get(decodeURIComponent(panelMatch[1]!));
    if (!panel) { send(response, 404, { ok: false, error: 'Panel not found' }); return; }
    if (panelMatch[2] === 'dispose') { panel.dispose(); send(response, 200, { ok: true }); return; }
    if (panelMatch[2] === 'activate') {
      for (const candidate of panels.values()) candidate.setActive(candidate === panel);
      send(response, 200, { ok: true }); return;
    }
    send(response, 200, await bridgeAssets(panel.webview.html), 'text/html; charset=utf-8');
    return;
  }
  if (url.pathname === '/document') {
    const payload = await body(request) as { documents?: DocumentSnapshot[] };
    const documents = payload.documents ?? [];
    runtime.activeDocumentUri = documents.find(snapshot => snapshot.active)?.uri ?? '';
    if (!documents.length) {
      for (const document of textDocuments.values()) { document.visible = false; document.isClosed = true; }
    }
    for (const snapshot of documents) {
      if (typeof snapshot.uri === 'string' && typeof snapshot.text === 'string') synchronizeDocument(snapshot);
    }
    send(response, 200, { ok: true });
    return;
  }
  if (url.pathname === '/command') {
    const payload = await body(request) as { command?: string; args?: unknown[] };
    if (!payload.command?.startsWith('codeforcesTrainer.')) { send(response, 400, { ok: false, error: 'Invalid command' }); return; }
    const result = await commands.executeCommand(payload.command, ...(payload.args ?? []));
    send(response, 200, { ok: true, result: result ?? null });
    return;
  }
  if (url.pathname === '/config') {
    if (request.method === 'GET') { send(response, 200, { ok: true, values: configuration }); return; }
    const payload = await body(request) as { key?: string; value?: unknown; values?: Record<string, unknown> };
    if (payload.values) {
      for (const [key, value] of Object.entries(payload.values)) await saveConfiguration(key, value);
    } else if (payload.key) await saveConfiguration(payload.key, payload.value);
    send(response, 200, { ok: true, values: configuration });
    return;
  }
  if (url.pathname === '/external') {
    const payload = await body(request) as { url: string };
    await ideRequest('/external', { url: payload.url });
    send(response, 200, { ok: true });
    return;
  }
  if (url.pathname === '/shutdown') {
    send(response, 200, { ok: true });
    setTimeout(() => void shutdown(), 10);
    return;
  }
  send(response, 404, { ok: false, error: 'Not found' });
}

const server = createServer((request, response) => {
  void handleRequest(request, response).catch(error => {
    console.error(error);
    if (!response.headersSent) send(response, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    else response.end();
  });
});
const sockets = new Set<WebSocket>();
const webSocketServer = new WebSocketServer({ noServer: true });
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const panel = url.pathname === '/ws' && url.searchParams.get('token') === args.uiToken
    ? panels.get(url.searchParams.get('panel') ?? '') : undefined;
  if (!panel) { socket.destroy(); return; }
  webSocketServer.handleUpgrade(request, socket, head, webSocket => {
    sockets.add(webSocket);
    panel.attach(webSocket);
    webSocket.on('message', data => {
      try {
        const payload = JSON.parse(String(data));
        if (payload && typeof payload === 'object' && 'message' in payload) panel.webview.receive(payload.message);
      } catch { /* Ignore malformed page messages. */ }
    });
    webSocket.on('close', () => { sockets.delete(webSocket); panel.detach(webSocket); });
  });
});

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    deactivate();
    const context = (globalThis as any).__codeforcesTrainerContext;
    for (const disposable of context?.subscriptions ?? []) disposable.dispose();
  } catch { /* Continue process shutdown. */ }
  for (const socket of sockets) socket.close();
  webSocketServer.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

async function main(): Promise<void> {
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('CLion 本地服务启动失败。');
  baseUrl = `http://127.0.0.1:${address.port}`;
  const context = createExtensionContext(args.storageDir, args.extensionRoot);
  (globalThis as any).__codeforcesTrainerContext = context;
  activate(context as any);
  await commands.executeCommand('codeforcesTrainer.openDashboard');
  console.log(`CODEFORCES_TRAINER_READY ${JSON.stringify({ port: address.port, url: baseUrl, version: packageJson.version })}`);
}

void main().catch(error => {
  console.error(error);
  process.exit(1);
});

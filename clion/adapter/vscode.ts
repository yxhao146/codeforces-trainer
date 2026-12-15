import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DocumentSnapshot, ideRuntime } from './runtime';

export interface Disposable { dispose(): void }
export type Event<T> = (listener: (event: T) => unknown, thisArgs?: unknown, disposables?: Disposable[]) => Disposable;

export class EventEmitter<T> {
  private readonly listeners = new Set<(event: T) => unknown>();
  readonly event: Event<T> = (listener, thisArgs, disposables) => {
    const bound = thisArgs === undefined ? listener : listener.bind(thisArgs);
    this.listeners.add(bound);
    const disposable = { dispose: () => this.listeners.delete(bound) };
    disposables?.push(disposable);
    return disposable;
  };
  fire(event?: T): void {
    for (const listener of [...this.listeners]) void listener(event as T);
  }
  dispose(): void { this.listeners.clear(); }
}

export class Uri {
  private constructor(
    readonly scheme: string, readonly path: string, readonly fsPath: string,
    private readonly authority = '', private readonly query = '', private readonly fragment = ''
  ) {}
  static file(path: string): Uri {
    const absolute = resolve(path);
    return new Uri('file', absolute.replace(/\\/g, '/'), absolute);
  }
  static parse(value: string): Uri {
    if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value) && !/^[a-zA-Z]:[\\/]/.test(value)) {
      const url = new URL(value);
      if (url.protocol === 'file:') {
        const path = fileURLToPath(url);
        return new Uri('file', path.replace(/\\/g, '/'), path);
      }
      const scheme = url.protocol.slice(0, -1);
      const path = scheme === 'untitled' ? `${url.host}${url.pathname}` : url.pathname;
      return new Uri(scheme, path, path, url.host, url.search, url.hash);
    }
    return Uri.file(value);
  }
  static joinPath(base: Uri, ...parts: string[]): Uri {
    if (base.scheme === 'file') return Uri.file(resolve(base.fsPath, ...parts));
    const url = new URL(base.toString());
    url.pathname = [url.pathname, ...parts].join('/').replace(/\/+/g, '/');
    return Uri.parse(url.toString());
  }
  toString(): string {
    if (this.scheme === 'file') return pathToFileURL(this.fsPath).toString();
    if (this.scheme === 'untitled') return `untitled:${this.path}`;
    return `${this.scheme}://${this.authority}${this.path}${this.query}${this.fragment}`;
  }
}

export enum ViewColumn { Active = -1, Beside = -2, One = 1, Two = 2 }
export enum TreeItemCollapsibleState { None = 0, Collapsed = 1, Expanded = 2 }
export enum ConfigurationTarget { Global = 1, Workspace = 2, WorkspaceFolder = 3 }
export enum ProgressLocation { SourceControl = 1, Window = 10, Notification = 15 }

export class ThemeIcon { constructor(readonly id: string) {} }
export class TreeItem {
  description?: string;
  tooltip?: string;
  iconPath?: unknown;
  contextValue?: string;
  command?: { command: string; title: string; arguments?: unknown[] };
  constructor(readonly label: string, readonly collapsibleState = TreeItemCollapsibleState.None) {}
}
export interface TreeDataProvider<T> {
  onDidChangeTreeData?: Event<T | undefined>;
  getTreeItem(element: T): TreeItem;
  getChildren(element?: T): T[] | Promise<T[]>;
}
export interface QuickPickItem { label: string; description?: string; detail?: string }
export interface SecretStorage {
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class Memento {
  private values: Record<string, unknown>;
  constructor(private readonly file: string) {
    try { this.values = JSON.parse(readFileSync(file, 'utf8')); }
    catch { this.values = {}; }
  }
  get<T>(key: string, defaultValue?: T): T | undefined {
    return Object.hasOwn(this.values, key) ? this.values[key] as T : defaultValue;
  }
  keys(): readonly string[] { return Object.keys(this.values); }
  async update(key: string, value: unknown): Promise<void> {
    if (value === undefined) delete this.values[key];
    else this.values[key] = value;
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.values, null, 2), 'utf8');
    renameSync(temporary, this.file);
  }
}

export class IdeSecretStorage implements SecretStorage {
  async get(key: string): Promise<string | undefined> {
    const result = await ideRuntime().ideRequest<{ value?: string }>('/secret/get', { key });
    return result.value || undefined;
  }
  async store(key: string, value: string): Promise<void> {
    await ideRuntime().ideRequest('/secret/store', { key, value });
  }
  async delete(key: string): Promise<void> {
    await ideRuntime().ideRequest('/secret/delete', { key });
  }
}

export class TabInputText { constructor(readonly uri: Uri) {} }

export class ClionTextDocument {
  private text: string;
  isDirty = false;
  isClosed = false;
  visible = false;
  constructor(readonly uri: Uri, text: string, readonly languageId = '') {
    this.text = text;
  }
  get fileName(): string { return this.uri.fsPath; }
  getText(): string { return this.text; }
  update(snapshot: DocumentSnapshot): void {
    this.text = snapshot.text;
    this.isDirty = Boolean(snapshot.isDirty);
    this.isClosed = Boolean(snapshot.isClosed);
    this.visible = Boolean(snapshot.visible);
    if (snapshot.languageId) (this as { languageId: string }).languageId = snapshot.languageId;
  }
}
export type TextDocument = ClionTextDocument;
export interface TextEditor { document: TextDocument; viewColumn: ViewColumn }
export const textDocuments = new Map<string, ClionTextDocument>();

export function synchronizeDocument(snapshot: DocumentSnapshot): ClionTextDocument {
  const key = snapshot.uri;
  let document = textDocuments.get(key);
  if (!document) {
    document = new ClionTextDocument(Uri.parse(key), snapshot.text, snapshot.languageId);
    textDocuments.set(key, document);
  } else document.update(snapshot);
  const runtime = ideRuntime();
  if (snapshot.active) runtime.activeDocumentUri = key;
  else if (runtime.activeDocumentUri === key && snapshot.visible === false) runtime.activeDocumentUri = '';
  return document;
}

class Webview {
  options: unknown;
  private readonly messageEmitter = new EventEmitter<unknown>();
  readonly onDidReceiveMessage = this.messageEmitter.event;
  private htmlValue = '';
  readonly cspSource: string;
  constructor(private readonly panel: ClionWebviewPanel) {
    this.cspSource = ideRuntime().baseUrl;
  }
  get html(): string { return this.htmlValue; }
  set html(value: string) {
    this.htmlValue = value;
    this.panel.revision += 1;
    this.panel.notify('updated');
  }
  asWebviewUri(uri: Uri): Uri {
    const runtime = ideRuntime();
    const prefix = Uri.file(runtime.extensionRoot).toString();
    const source = uri.toString();
    if (!source.startsWith(prefix)) throw new Error('CLion 页面只能加载插件内资源。');
    const relative = uri.fsPath.slice(Uri.file(runtime.extensionRoot).fsPath.length).replace(/^[\\/]/, '').replace(/\\/g, '/');
    return Uri.parse(`${runtime.baseUrl}/resource/${relative.split('/').map(encodeURIComponent).join('/')}?token=${encodeURIComponent(runtime.uiToken)}`);
  }
  async postMessage(message: unknown): Promise<void> {
    this.panel.deliver(message);
  }
  receive(message: unknown): void { this.messageEmitter.fire(message); }
}

type PanelListener = (event: { webviewPanel: ClionWebviewPanel }) => unknown;
export class ClionWebviewPanel {
  readonly webview: Webview;
  readonly id: string;
  readonly url: string;
  title: string;
  iconPath?: unknown;
  active = true;
  revision = 0;
  readonly viewType: string;
  private disposed = false;
  private readonly disposeEmitter = new EventEmitter<void>();
  private readonly stateEmitter = new EventEmitter<{ webviewPanel: ClionWebviewPanel }>();
  readonly onDidDispose = this.disposeEmitter.event;
  readonly onDidChangeViewState: Event<{ webviewPanel: ClionWebviewPanel }> = this.stateEmitter.event;
  private socket?: { readyState: number; send: (data: string) => void };
  private readonly pendingMessages: unknown[] = [];

  constructor(viewType: string, title: string, id: string) {
    this.viewType = viewType;
    this.title = title;
    this.id = id;
    const runtime = ideRuntime();
    this.url = `${runtime.baseUrl}/panel/${encodeURIComponent(id)}?token=${encodeURIComponent(runtime.uiToken)}`;
    this.webview = new Webview(this);
    panels.set(id, this);
    this.notify('created');
  }
  reveal(): void {
    for (const panel of panels.values()) panel.setActive(panel === this);
    this.notify('revealed');
  }
  setActive(active: boolean): void {
    if (this.disposed || this.active === active) return;
    this.active = active;
    this.stateEmitter.fire({ webviewPanel: this });
  }
  attach(socket?: { readyState: number; send: (data: string) => void }): void {
    this.socket = socket;
    if (!socket) return;
    while (this.pendingMessages.length) socket.send(JSON.stringify(this.pendingMessages.shift()));
  }
  detach(socket: { readyState: number; send: (data: string) => void }): void {
    if (this.socket === socket) this.socket = undefined;
  }
  deliver(message: unknown): void {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message));
    else this.pendingMessages.push(message);
  }
  notify(event: 'created' | 'updated' | 'revealed' | 'disposed'): void {
    ideRuntime().panelChanged({
      id: this.id, type: this.viewType, title: this.title, url: this.url,
      active: this.active, revision: this.revision
    }, event);
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    panels.delete(this.id);
    this.attach(undefined);
    this.notify('disposed');
    this.disposeEmitter.fire();
  }
}
export type WebviewPanel = ClionWebviewPanel;
export const panels = new Map<string, ClionWebviewPanel>();

interface WebviewView { webview: { options: unknown; html: string }; visible: boolean; onDidChangeVisibility: Event<void> }
export interface WebviewViewProvider { resolveWebviewView(view: WebviewView): void }

const commandHandlers = new Map<string, (...args: any[]) => unknown>();
export const commands = {
  registerCommand(id: string, handler: (...args: any[]) => unknown): Disposable {
    commandHandlers.set(id, handler);
    return { dispose: () => commandHandlers.delete(id) };
  },
  async executeCommand<T = unknown>(id: string, ...args: any[]): Promise<T> {
    if (id === 'workbench.action.closeSidebar') return undefined as T;
    const handler = commandHandlers.get(id);
    if (!handler) throw new Error(`命令不可用：${id}`);
    return await handler(...args) as T;
  }
};

class Configuration {
  constructor(private readonly section: string) {}
  get<T>(key: string, defaultValue?: T): T | undefined {
    const runtime = ideRuntime() as ReturnType<typeof ideRuntime> & { configuration?: Record<string, unknown> };
    const values = runtime.configuration ?? {};
    const fullKey = this.section ? `${this.section}.${key}` : key;
    return Object.hasOwn(values, fullKey) ? values[fullKey] as T : defaultValue;
  }
  async update(key: string, value: unknown): Promise<void> {
    const runtime = ideRuntime() as ReturnType<typeof ideRuntime> & {
      configuration?: Record<string, unknown>;
      saveConfiguration?: (key: string, value: unknown) => Promise<void>;
    };
    const fullKey = this.section ? `${this.section}.${key}` : key;
    if (!runtime.saveConfiguration) throw new Error('CLion 设置存储尚未初始化。');
    await runtime.saveConfiguration(fullKey, value);
  }
}

export const workspace = {
  getConfiguration(section: string): Configuration { return new Configuration(section); },
  onDidChangeConfiguration: (listener: (event: { affectsConfiguration: (section: string) => boolean }) => unknown): Disposable =>
    ideRuntime().configurationEmitter.event(listener),
  async openTextDocument(source: Uri | string | { language?: string; content?: string }): Promise<TextDocument> {
    if (typeof source === 'object' && !(source instanceof Uri)) {
      const id = `Codeforces-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const extension = source.language === 'python' ? 'py' : source.language === 'java' ? 'java' : source.language === 'json' ? 'json' : 'cpp';
      const uri = Uri.parse(`untitled:${id}.${extension}`);
      const document = new ClionTextDocument(uri, source.content ?? '', source.language ?? 'plaintext');
      document.visible = false;
      textDocuments.set(uri.toString(), document);
      return document;
    }
    const uri = source instanceof Uri ? source : Uri.file(source);
    const key = uri.toString();
    const existing = textDocuments.get(key);
    if (existing && !existing.isClosed) return existing;
    const content = readFileSync(uri.fsPath, 'utf8');
    const document = new ClionTextDocument(uri, content, extname(uri.fsPath).slice(1));
    document.visible = false;
    textDocuments.set(key, document);
    return document;
  },
  asRelativePath(uri: Uri): string { return uri.fsPath; }
};

async function showMessage(level: string, message: string, items: unknown[]): Promise<string | undefined> {
  const actions = items.filter((item): item is string => typeof item === 'string');
  if (!actions.length) {
    void ideRuntime().ideRequest('/notify', { level, message }).catch(() => undefined);
    return undefined;
  }
  const result = await ideRuntime().ideRequest<{ selection?: string }>('/dialog', { kind: 'message', level, message, actions });
  return result.selection;
}

async function showTextDocument(document: TextDocument, options?: { viewColumn?: ViewColumn; preserveFocus?: boolean; preview?: boolean }): Promise<TextEditor> {
  const runtime = ideRuntime();
  const result = document.uri.scheme === 'untitled'
    ? await runtime.ideRequest<DocumentSnapshot>('/open-untitled', {
      uri: document.uri.toString(), name: document.uri.path,
      language: document.languageId, content: document.getText(), focus: !options?.preserveFocus
    })
    : await runtime.ideRequest<DocumentSnapshot>('/open-file', { path: document.uri.fsPath, focus: !options?.preserveFocus });
  synchronizeDocument({ ...result, uri: document.uri.toString(), active: true, visible: true });
  return { document, viewColumn: options?.viewColumn ?? ViewColumn.Two };
}

export const window = {
  get activeTextEditor(): TextEditor | undefined {
    const document = textDocuments.get(ideRuntime().activeDocumentUri);
    return document && !document.isClosed ? { document, viewColumn: ViewColumn.Two } : undefined;
  },
  get visibleTextEditors(): TextEditor[] {
    return [...textDocuments.values()].filter(document => document.visible && !document.isClosed)
      .map(document => ({ document, viewColumn: ViewColumn.Two }));
  },
  createWebviewPanel(viewType: string, title: string, _column: ViewColumn, _options: unknown): WebviewPanel {
    const id = viewType.endsWith('.dashboard') ? 'dashboard' : `${viewType}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
    return new ClionWebviewPanel(viewType, title, id);
  },
  registerWebviewViewProvider(_id: string, _provider: WebviewViewProvider): Disposable {
    return { dispose: () => undefined };
  },
  showTextDocument,
  showInputBox: async (options: { title?: string; prompt?: string; placeHolder?: string; value?: string; password?: boolean; validateInput?: (value: string) => string | undefined }): Promise<string | undefined> => {
    let prompt = options.prompt ?? '';
    for (;;) {
      const result = await ideRuntime().ideRequest<{ value?: string }>('/dialog', {
        kind: 'input', title: options.title ?? 'Codeforces Trainer', prompt,
        value: options.value ?? '', placeholder: options.placeHolder ?? '', password: Boolean(options.password)
      });
      if (result.value === undefined) return undefined;
      const validation = options.validateInput?.(result.value);
      if (!validation) return result.value;
      prompt = `${options.prompt ?? ''}\n${validation}`.trim();
    }
  },
  showQuickPick: async <T extends QuickPickItem>(items: T[], options: { title?: string } = {}): Promise<T | undefined> => {
    const result = await ideRuntime().ideRequest<{ index?: number }>('/dialog', {
      kind: 'quickPick', title: options.title ?? 'Codeforces Trainer',
      items: items.map(item => ({ label: item.label.replace(/\$\([^)]*\)\s*/g, ''), description: item.description ?? '', detail: item.detail ?? '' }))
    });
    return result.index === undefined || result.index < 0 ? undefined : items[result.index];
  },
  showOpenDialog: async (options: { title?: string; filters?: Record<string, string[]> }): Promise<Uri[] | undefined> => {
    const result = await ideRuntime().ideRequest<{ paths: string[] }>('/dialog', { kind: 'openFile', title: options.title ?? '选择代码文件', filters: options.filters ?? {} });
    return result.paths.length ? result.paths.map(Uri.file) : undefined;
  },
  showInformationMessage: (message: string, ...items: unknown[]) => showMessage('information', message, items),
  showWarningMessage: (message: string, ...items: unknown[]) => showMessage('warning', message, items),
  showErrorMessage: (message: string, ...items: unknown[]) => showMessage('error', message, items),
  withProgress: async <T>(_options: unknown, task: (progress: { report: (value: unknown) => void }, token: { isCancellationRequested: boolean }) => Promise<T>): Promise<T> =>
    task({ report: () => undefined }, { isCancellationRequested: false }),
  get tabGroups() {
    return {
      get all() {
        const documents = [...textDocuments.values()].filter(document => document.visible && !document.isClosed);
        const active = documents.find(document => document.uri.toString() === ideRuntime().activeDocumentUri) ?? documents[0];
        return [{
          isActive: true, viewColumn: ViewColumn.Two,
          activeTab: active ? { input: new TabInputText(active.uri) } : undefined,
          tabs: documents.map(document => ({ input: new TabInputText(document.uri) }))
        }];
      },
      close: async (tabs: Array<{ input: TabInputText }>, _force?: boolean): Promise<boolean> => {
        for (const tab of tabs) {
          await ideRuntime().ideRequest('/close-file', { uri: tab.input.uri.toString(), path: tab.input.uri.fsPath });
          const document = textDocuments.get(tab.input.uri.toString());
          if (document) { document.visible = false; document.isClosed = true; }
        }
        return true;
      }
    };
  }
};

export const env = {
  clipboard: {
    writeText: async (value: string): Promise<void> => { await ideRuntime().ideRequest('/clipboard/write', { value }); },
    readText: async (): Promise<string> => (await ideRuntime().ideRequest<{ value: string }>('/clipboard/read', {})).value
  },
  openExternal: async (uri: Uri): Promise<boolean> => {
    await ideRuntime().ideRequest('/external', { url: uri.toString() });
    return true;
  }
};

export interface ExtensionContext {
  readonly subscriptions: Disposable[];
  readonly globalState: Memento;
  readonly secrets: SecretStorage;
  readonly extensionUri: Uri;
  readonly globalStorageUri: Uri;
}

export function createExtensionContext(storageDir: string, extensionRoot: string): ExtensionContext {
  return {
    subscriptions: [],
    globalState: new Memento(resolve(storageDir, 'global-state.json')),
    secrets: new IdeSecretStorage(),
    extensionUri: Uri.file(extensionRoot),
    globalStorageUri: Uri.file(resolve(storageDir, 'cache'))
  };
}

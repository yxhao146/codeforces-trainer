import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { WebSocket, WebSocketServer } from 'ws';
import { ProblemArea, ProblemKey } from '../types';
import { ContestRegistrationStatus, RegisterResult, SubmitResult } from '../api/websiteClient';

const SECRET_KEY = 'codeforcesTrainer.browserBridgeToken.v1';
const PORT = 32123;

interface BridgeRequest {
  type: 'statement' | 'submit' | 'register' | 'registrationStatuses';
  key?: ProblemKey;
  source?: string;
  language?: string;
  area?: ProblemArea;
  contestId?: number;
  contestIds?: number[];
  mode?: 'regular' | 'virtual';
  rated?: boolean;
}

export class BrowserBridgeServer implements vscode.Disposable {
  private server?: WebSocketServer;
  private client?: WebSocket;
  private token = '';
  private sequence = 0;
  private readonly pending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private startPromise?: Promise<void>;
  private readonly connectionEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeConnection = this.connectionEmitter.event;

  constructor(private readonly secrets: vscode.SecretStorage) {}

  get connected(): boolean {
    return this.client?.readyState === WebSocket.OPEN;
  }

  async start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.startInternal();
    return this.startPromise;
  }

  private async startInternal(): Promise<void> {
    this.token = await this.secrets.get(SECRET_KEY) ?? '';
    if (!this.token) {
      this.token = randomBytes(24).toString('hex');
      await this.secrets.store(SECRET_KEY, this.token);
    }
    const server = new WebSocketServer({ host: '127.0.0.1', port: PORT });
    this.server = server;
    server.on('connection', socket => this.accept(socket));
    server.on('error', error => {
      console.error('Codeforces browser bridge error:', error);
      this.rejectAll(new Error(`浏览器桥接服务异常：${error.message}`));
    });
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
  }

  async copyToken(): Promise<void> {
    await this.start();
    await vscode.env.clipboard.writeText(this.token);
    vscode.window.showInformationMessage('浏览器桥接令牌已复制。请粘贴到 Edge 的 Codeforces Bridge 扩展弹窗中。');
  }

  private async request<T>(request: BridgeRequest): Promise<T> {
    await this.start();
    const socket = this.client;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('Edge 辅助扩展未连接。请加载 browser-extension，在扩展弹窗中粘贴桥接令牌，并保持浏览器运行。');
    }
    const id = `${Date.now()}-${++this.sequence}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('浏览器处理超时。请在 Edge 标签页中完成登录或人机验证后重试。'));
      }, 120_000);
      this.pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, ...request }), error => {
        if (!error) return;
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  async getStatement(key: ProblemKey, area: ProblemArea = 'problemset'): Promise<string> {
    return this.request<string>({ type: 'statement', key, area });
  }

  async submit(key: ProblemKey, source: string, language: string, area: ProblemArea = 'problemset'): Promise<SubmitResult> {
    return this.request<SubmitResult>({ type: 'submit', key, source, language, area });
  }

  async registerContest(contestId: number, mode: 'regular' | 'virtual', rated = true): Promise<RegisterResult> {
    return this.request<RegisterResult>({ type: 'register', contestId, mode, rated });
  }

  async getContestRegistrationStatuses(contestIds: number[]): Promise<ContestRegistrationStatus[]> {
    return this.request<ContestRegistrationStatus[]>({ type: 'registrationStatuses', contestIds });
  }

  private accept(socket: WebSocket): void {
    const authenticationTimer = setTimeout(() => socket.close(1008, 'Authentication required'), 5000);
    socket.once('message', data => {
      clearTimeout(authenticationTimer);
      try {
        const message = JSON.parse(String(data));
        if (message.type !== 'hello' || message.token !== this.token) {
          socket.close(1008, 'Invalid token');
          return;
        }
        if (this.client && this.client !== socket) this.client.close(1000, 'Replaced');
        this.client = socket;
        this.connectionEmitter.fire();
        socket.send(JSON.stringify({ type: 'ready' }));
        socket.on('message', response => this.receive(String(response)));
        socket.on('close', () => {
          if (this.client === socket) {
            this.client = undefined;
            this.connectionEmitter.fire();
            this.rejectAll(new Error('浏览器辅助扩展已断开。'));
          }
        });
      } catch {
        socket.close(1008, 'Invalid hello');
      }
    });
  }

  private receive(raw: string): void {
    try {
      const message = JSON.parse(raw);
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.ok) pending.resolve(message.data);
      else pending.reject(new Error(String(message.error || '浏览器请求失败。')));
    } catch {
      // Ignore malformed browser messages; they cannot affect pending requests.
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  dispose(): void {
    this.rejectAll(new Error('IDE 扩展已停用。'));
    this.client?.close();
    this.server?.close();
  }
}

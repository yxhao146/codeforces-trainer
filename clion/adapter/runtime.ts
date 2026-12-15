import type { EventEmitter } from './vscode';

export interface DocumentSnapshot {
  uri: string;
  text: string;
  languageId?: string;
  isDirty?: boolean;
  isClosed?: boolean;
  active?: boolean;
  visible?: boolean;
}

export interface IdeRuntime {
  extensionRoot: string;
  storageDir: string;
  baseUrl: string;
  uiToken: string;
  activeDocumentUri: string;
  configuration: Record<string, unknown>;
  readonly configurationEmitter: EventEmitter<{ affectsConfiguration: (section: string) => boolean }>;
  saveConfiguration(key: string, value: unknown): Promise<void>;
  ideRequest<T = any>(path: string, body?: unknown): Promise<T>;
  panelChanged(panel: unknown, event: 'created' | 'updated' | 'revealed' | 'disposed'): void;
}

let current: IdeRuntime | undefined;

export function setIdeRuntime(runtime: IdeRuntime): void {
  current = runtime;
}

export function ideRuntime(): IdeRuntime {
  if (!current) throw new Error('CLion 适配层尚未初始化。');
  return current;
}

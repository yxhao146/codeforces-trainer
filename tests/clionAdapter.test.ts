import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { EventEmitter, Memento, Uri, synchronizeDocument, textDocuments } from '../clion/adapter/vscode';
import { setIdeRuntime } from '../clion/adapter/runtime';

test('CLion URI preserves external authority, query and fragment', () => {
  const external = 'https://codeforces.com/contest/2000/problem/A?locale=en#statement';
  assert.equal(Uri.parse(external).toString(), external);
  const resource = 'http://127.0.0.1:12345/resource/media/main.js?token=abc';
  assert.equal(Uri.parse(resource).toString(), resource);
});

test('CLion file URI round-trips a Windows path', () => {
  const file = Uri.file('D:/workspace/a problem.cpp');
  assert.equal(Uri.parse(file.toString()).fsPath, file.fsPath);
  assert.match(file.toString(), /a%20problem\.cpp$/);
});

test('CLion Memento atomically persists and deletes values', async () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'trainer-clion-memento-'));
  try {
    const file = resolve(directory, 'state.json');
    const state = new Memento(file);
    await state.update('plan', { items: [1, 2] });
    assert.deepEqual(new Memento(file).get('plan'), { items: [1, 2] });
    await state.update('plan', undefined);
    assert.equal(new Memento(file).get('plan'), undefined);
    assert.doesNotThrow(() => JSON.parse(readFileSync(file, 'utf8')));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('CLion document synchronization keeps unsaved editor text', () => {
  const configurationEmitter = new EventEmitter<{ affectsConfiguration: (section: string) => boolean }>();
  setIdeRuntime({
    extensionRoot: '.', storageDir: '.', baseUrl: '', uiToken: '', activeDocumentUri: '', configuration: {}, configurationEmitter,
    saveConfiguration: async () => undefined,
    ideRequest: async <T>(): Promise<T> => ({}) as T, panelChanged: () => undefined
  });
  const uri = Uri.file('D:/workspace/main.cpp').toString();
  synchronizeDocument({ uri, text: 'saved', visible: true, active: true });
  synchronizeDocument({ uri, text: 'unsaved change', isDirty: true, visible: true, active: true });
  assert.equal(textDocuments.get(uri)?.getText(), 'unsaved change');
  assert.equal(textDocuments.get(uri)?.isDirty, true);
  textDocuments.clear();
});

import { ProblemKey, SourceBinding, problemId } from '../types';

export function sourceBindingKey(key: ProblemKey): string {
  return problemId(key);
}

export function saveSourceBinding(bindings: Record<string, SourceBinding>, key: ProblemKey, uri: string, language: string, now = Date.now()): Record<string, SourceBinding> {
  return { ...bindings, [sourceBindingKey(key)]: { uri, language, updatedAt: now } };
}

export function resolveSourceBinding(bindings: Record<string, SourceBinding>, key: ProblemKey): SourceBinding | undefined {
  const binding = bindings[sourceBindingKey(key)];
  return binding && typeof binding.uri === 'string' && binding.uri ? binding : undefined;
}

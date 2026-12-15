import type { SecretStorage } from 'vscode';
import { config, DEEPSEEK_API_KEY_SECRET, DEEPL_API_KEY_SECRET, USER_AGENT } from '../config';
import { ProblemDocument } from '../types';
import { translateStatementHtml } from './statementTranslation';
import { DeepSeekTranslationEngine, DeepLTranslationEngine, MicrosoftTranslationEngine, MyMemoryTranslationEngine, TranslationEngine, TranslationProvider } from './translationProviders';
import { StorageService } from './storageService';
import { runWithTranslationFallback } from './translationFallback';

export class TranslationService {
  private readonly cache = new Map<string, string>();
  private microsoft?: MicrosoftTranslationEngine;
  constructor(private readonly storage: StorageService, private readonly secrets: SecretStorage, private readonly onFallback: (message: string) => void = () => {}) {}
  private getEngine(provider: TranslationProvider, deepSeekKey: string, deepLKey: string): TranslationEngine {
    if (provider === 'deepseek') return new DeepSeekTranslationEngine(deepSeekKey, config.deepSeekModel, USER_AGENT);
    if (provider === 'deepl') return new DeepLTranslationEngine(deepLKey, USER_AGENT);
    if (provider === 'microsoft') { this.microsoft ??= new MicrosoftTranslationEngine(USER_AGENT); return this.microsoft; }
    return new MyMemoryTranslationEngine(config.translationEndpoint, config.translationEmail, USER_AGENT);
  }
  private cachedEngine(provider: TranslationProvider, deepSeekKey: string, deepLKey: string): TranslationEngine {
    const engine = this.getEngine(provider, deepSeekKey, deepLKey);
    return {
      supportsHtml: engine.supportsHtml,
      translate: async (texts, target, html) => {
        const translated = new Array<string>(texts.length), missing: string[] = [], missingIndexes: number[] = [];
        texts.forEach((text, index) => {
          const cached = this.cache.get(this.cacheKey(provider, target, html, text));
          if (cached !== undefined) translated[index] = cached;
          else { missing.push(text); missingIndexes.push(index); }
        });
        if (missing.length) {
          const results = await engine.translate(missing, target, html);
          if (results.length !== missing.length) throw new Error('翻译缓存写入前的结果数量不一致');
          results.forEach((text, index) => { const targetIndex = missingIndexes[index]!; translated[targetIndex] = text; this.cache.set(this.cacheKey(provider, target, html, texts[targetIndex]!), text); });
        }
        while (this.cache.size > 1000) this.cache.delete(this.cache.keys().next().value!);
        return translated;
      }
    };
  }
  private cacheKey(provider: TranslationProvider, target: string, html: boolean, text: string): string {
    const providerKey = provider === 'deepseek' ? `${provider}:${config.deepSeekModel}` : provider;
    return `${providerKey}\0${target}\0${html ? 'html' : 'plain'}\0${text}`;
  }
  async translate(document: ProblemDocument, force = false): Promise<ProblemDocument> {
    const target = config.translationTarget;
    if (!force && document.translatedHtml && document.translatedTarget === target && document.translatedProvider) return document;
    const [storedDeepSeekKey, storedDeepLKey] = await Promise.all([this.secrets.get(DEEPSEEK_API_KEY_SECRET), this.secrets.get(DEEPL_API_KEY_SECRET)]);
    const deepSeekKey = storedDeepSeekKey?.trim() ?? '', deepLKey = storedDeepLKey?.trim() ?? '';
    const providers: TranslationProvider[] = [];
    if (deepSeekKey) providers.push('deepseek'); if (deepLKey) providers.push('deepl'); providers.push('microsoft', 'mymemory');
    return runWithTranslationFallback(providers.map(id => ({ id, name: id === 'deepseek' ? 'DeepSeek' : id === 'deepl' ? 'DeepL' : id === 'microsoft' ? '微软翻译' : 'MyMemory' })), async provider => {
      const engine = this.cachedEngine(provider, deepSeekKey, deepLKey);
      const result = await translateStatementHtml(document.originalHtml, target, { supportsHtml: engine.supportsHtml, translateBatch: (texts, language, html) => engine.translate(texts, language, html) });
      const updated: ProblemDocument = { ...document, translatedHtml: result.html, translatedTarget: target, translatedProvider: provider };
      await this.storage.saveDocument(updated); return updated;
    }, this.onFallback);
  }
}

export interface FallbackProvider<P> { id: P; name: string }
export async function runWithTranslationFallback<P, T>(
  providers: Array<FallbackProvider<P>>,
  operation: (provider: P) => Promise<T>,
  onFallback: (message: string) => void = () => {}
): Promise<T> {
  const errors: string[] = [];
  for (const provider of providers) {
    try {
      const result = await operation(provider.id);
      if (errors.length) onFallback(`已回退到${provider.name}翻译。${errors.join('；')}`);
      return result;
    } catch (error) {
      errors.push(`${provider.name}：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`翻译失败，已保留英文原文。${errors.join('；')}`);
}

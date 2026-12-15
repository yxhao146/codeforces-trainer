import * as cheerio from 'cheerio';
import sanitizeHtml from 'sanitize-html';
import { normalizeMathJax } from './statementMath';

export interface StatementTranslationBackend {
  readonly supportsHtml: boolean;
  translateBatch(texts: string[], target: string, html: boolean): Promise<string[]>;
}

export interface StatementTranslationResult {
  html: string;
  translatedUnits: number;
}

const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, center, div';
const EXCLUDED_SELECTOR = 'pre, code, script, style, .MathJax, .tex-span, .sample-tests';

function containsTranslatableText(element: cheerio.Cheerio<any>): boolean {
  const copy = element.clone();
  copy.find(EXCLUDED_SELECTOR).remove();
  return /[\p{L}]/u.test(copy.text());
}

function sanitizeTranslatedStatement(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ['div', 'p', 'span', 'br', 'b', 'strong', 'i', 'em', 'u', 'sub', 'sup', 'center', 'ul', 'ol', 'li', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'img', 'a', 'h1', 'h2', 'h3', 'blockquote'],
    allowedAttributes: {
      '*': ['class', 'style'],
      img: ['src', 'alt', 'width', 'height'],
      a: ['href', 'title'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan']
    },
    allowedSchemes: ['https', 'http', 'data'],
    allowedStyles: {
      '*': {
        'text-align': [/^(left|right|center|justify)$/],
        'font-weight': [/^(bold|normal)$/],
        'font-style': [/^(italic|normal)$/]
      }
    }
  });
}

export async function translateStatementHtml(
  originalHtml: string,
  target: string,
  backend: StatementTranslationBackend
): Promise<StatementTranslationResult> {
  const $ = cheerio.load(`<div id="translation-root">${originalHtml}</div>`);
  const root = $('#translation-root');
  normalizeMathJax(root, $);
  let translatedUnits = 0;

  if (backend.supportsHtml) {
    const blocks = root.find(BLOCK_SELECTOR).filter((_, node) => {
      const element = $(node);
      return element.closest(EXCLUDED_SELECTOR).length === 0
        && element.find(BLOCK_SELECTOR).length === 0
        && containsTranslatableText(element);
    }).toArray();
    const sources = blocks.map(node => {
      const copy = $(node).clone();
      copy.find(EXCLUDED_SELECTOR).each((_, excluded) => {
        $(excluded).attr('translate', 'no').addClass('notranslate');
      });
      return copy.html() ?? '';
    });
    if (sources.length) {
      const translated = await backend.translateBatch(sources, target, true);
      if (translated.length !== blocks.length) throw new Error('题面段落译文数量不一致');
      blocks.forEach((node, index) => $(node).html(translated[index]!));
      translatedUnits += blocks.length;
    }

    const coveredText = new Set<any>();
    blocks.forEach(block => {
      $(block).find('*').addBack().contents().each((_, node) => {
        if (node.type === 'text') coveredText.add(node);
      });
    });
    const standalone: any[] = root.find('*').addBack().contents().filter((_, node: any) => {
      if (node.type !== 'text' || !node.data?.trim() || coveredText.has(node)) return false;
      return $(node.parent).closest(EXCLUDED_SELECTOR).length === 0 && /[\p{L}]/u.test(node.data);
    }).toArray();
    if (standalone.length) {
      const translated = await backend.translateBatch(standalone.map(node => node.data), target, false);
      if (translated.length !== standalone.length) throw new Error('独立文本译文数量不一致');
      standalone.forEach((node, index) => { node.data = translated[index]!; });
      translatedUnits += standalone.length;
    }
  } else {
    const nodes: any[] = root.find('*').addBack().contents().filter((_, node: any) => {
      if (node.type !== 'text' || !node.data?.trim()) return false;
      return $(node.parent).closest(EXCLUDED_SELECTOR).length === 0 && /[\p{L}]/u.test(node.data);
    }).toArray();
    if (nodes.length) {
      const translated = await backend.translateBatch(nodes.map(node => node.data), target, false);
      if (translated.length !== nodes.length) throw new Error('文本节点译文数量不一致');
      nodes.forEach((node, index) => { node.data = translated[index]!; });
      translatedUnits = nodes.length;
    }
  }

  if (translatedUnits === 0) throw new Error('题面中没有可翻译的文本。');
  return { html: sanitizeTranslatedStatement(root.html() ?? ''), translatedUnits };
}

import type * as cheerio from 'cheerio';

const mathSymbols: Record<string, string> = {
  le: '≤', leq: '≤', ge: '≥', geq: '≥', lt: '<', gt: '>', ne: '≠', neq: '≠',
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
  ldots: '…', cdots: '…', dots: '…',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', leftrightarrow: '↔',
  infty: '∞', sum: '∑', prod: '∏', int: '∫',
  in: '∈', notin: '∉', subseteq: '⊆', supseteq: '⊇', subset: '⊂', supset: '⊃',
  cup: '∪', cap: '∩', setminus: '∖', mid: '∣', parallel: '∥', perp: '⊥',
  oplus: '⊕', bigoplus: '⨁', ominus: '⊖', otimes: '⊗', bigotimes: '⨂', oslash: '⊘',
  approx: '≈', sim: '∼', simeq: '≃', equiv: '≡', propto: '∝',
  forall: '∀', exists: '∃', emptyset: '∅', varnothing: '∅', land: '∧', lor: '∨', neg: '¬',
  lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', langle: '⟨', rangle: '⟩',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ',
  chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ',
  Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  left: '', right: '', quad: '  ', qquad: '    '
};

const mathColors: Record<string, string> = {
  red: 'red', blue: 'blue', green: 'green', orange: 'orange', purple: 'purple'
};

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]!);

function renderTex(source: string): string {
  let tex = source;
  for (let pass = 0; pass < 6; pass++) {
    const unwrapped = tex.replace(/\\(?:text|mathrm|mathbf|mathit|mathtt|mathcal|operatorname|overline|underline)\s*\{([^{}]*)\}/g, '$1');
    if (unwrapped === tex) break;
    tex = unwrapped;
  }
  for (let pass = 0; pass < 6; pass++) {
    const flattened = tex.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
    if (flattened === tex) break;
    tex = flattened;
  }
  tex = tex
    .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
    .replace(/\\([A-Za-z]+)/g, (command, name: string) => Object.prototype.hasOwnProperty.call(mathSymbols, name) ? mathSymbols[name]! : command)
    .replace(/\\[,;:!]/g, ' ')
    .replace(/\\([{}_%&#\[\]])/g, '$1')
    .replace(/\\\\/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, ' ');

  let html = escapeHtml(tex);
  const renderColor = (_match: string, name: string, content: string): string => {
    const className = mathColors[name.toLowerCase()];
    return className ? `<span class="tex-color-${className}">${content}</span>` : content;
  };
  for (let pass = 0; pass < 6; pass++) {
    const colored = html.replace(/\{\\color\s*\{([A-Za-z]+)\}\s*\{([^{}]*)\}\}/g, renderColor);
    if (colored === html) break;
    html = colored;
  }
  html = html.replace(/\\color\s*\{([A-Za-z]+)\}\s*\{([^{}]*)\}/g, renderColor);
  for (let pass = 0; pass < 8; pass++) {
    const scripted = html.replace(/([_^])\{([^{}]*)\}/g, (_, script: string, value: string) => script === '^' ? `<sup>${value}</sup>` : `<sub>${value}</sub>`);
    if (scripted === html) break;
    html = scripted;
  }
  return html.replace(/([_^])([A-Za-z0-9+\-])/g, (_, script: string, value: string) => script === '^' ? `<sup>${value}</sup>` : `<sub>${value}</sub>`);
}

function renderMathML(node: any, $: cheerio.CheerioAPI): string {
  if (node.type === 'text') return node.data?.trim() ? escapeHtml(node.data) : '';
  if (node.type !== 'tag') return '';
  const element = $(node), tag = String(node.tagName).toLowerCase();
  if (tag === 'annotation' || tag === 'annotation-xml') return '';
  const children = element.children().toArray();
  const content = () => element.contents().toArray().map(child => renderMathML(child, $)).join('');
  const child = (index: number) => children[index] ? renderMathML(children[index], $) : '';
  if (tag === 'msub') return `${child(0)}<sub>${child(1)}</sub>`;
  if (tag === 'msup') return `${child(0)}<sup>${child(1)}</sup>`;
  if (tag === 'msubsup') return `${child(0)}<sub>${child(1)}</sub><sup>${child(2)}</sup>`;
  if (tag === 'munder') return `${child(0)}<sub>${child(1)}</sub>`;
  if (tag === 'mover') return `${child(0)}<sup>${child(1)}</sup>`;
  if (tag === 'munderover') return `${child(0)}<sub>${child(1)}</sub><sup>${child(2)}</sup>`;
  if (tag === 'mfrac') return `(${child(0)})/(${child(1)})`;
  if (tag === 'msqrt') return `√(${content()})`;
  if (tag === 'mroot') return `√(${child(1)},${child(0)})`;
  if (tag === 'mspace') return ' ';
  return content();
}

/**
 * Keep one self-contained representation of each MathJax formula and convert
 * raw Codeforces $$$...$$$ formulas that have not been processed by MathJax.
 */
export function normalizeMathJax(statement: cheerio.Cheerio<any>, $: cheerio.CheerioAPI): void {
  statement.find('script[type^="math/tex"]').each((_, node) => {
    const script = $(node);
    const tex = script.text();
    const rendered = script.prev('.MathJax, mjx-container');
    if (!tex.trim() || !rendered.length) return;
    const preview = rendered.prev('.MathJax_Preview');
    const html = `<span class="tex-span">${renderTex(tex)}</span>`;
    if (preview.length) {
      preview.replaceWith(html);
      rendered.remove();
    } else rendered.replaceWith(html);
    script.remove();
  });
  statement.find('.MathJax_Preview').each((_, node) => {
    const preview = $(node);
    const rendered = preview.next('.MathJax, mjx-container');
    const math = rendered.find('.MJX_Assistive_MathML math, mjx-assistive-mml math').first();
    if (math.length) {
      preview.replaceWith(`<span class="tex-span">${renderMathML(math[0], $)}</span>`);
      rendered.next('script[type^="math/tex"]').remove();
      rendered.remove();
    } else if (preview.text().trim()) {
      preview.removeClass('MathJax_Preview').addClass('tex-span');
      rendered.remove();
    } else {
      preview.remove();
    }
  });
  statement.find('.MathJax, mjx-container').each((_, node) => {
    const rendered = $(node);
    const math = rendered.find('.MJX_Assistive_MathML math, mjx-assistive-mml math').first();
    if (!math.length) return;
    rendered.next('script[type^="math/tex"]').remove();
    rendered.replaceWith(`<span class="tex-span">${renderMathML(math[0], $)}</span>`);
  });
  statement.find('.MJX_Assistive_MathML, mjx-assistive-mml').remove();
  statement.find('*').addBack().contents().each((_, node) => {
    if (node.type !== 'text' || !node.data?.includes('$$$')) return;
    if (!node.parent || $(node.parent).closest('pre, code, script, style, .MathJax, .tex-span, .sample-tests').length) return;
    $(node).replaceWith(node.data.replace(/\$\$\$([\s\S]+?)\$\$\$/g, (_, tex: string) => `<span class="tex-span">${renderTex(tex)}</span>`));
  });
  statement.find('.tex-span').each((_, node) => {
    $(node).find('*').addBack().contents().each((_, child) => {
      if (child.type !== 'text' || !child.data?.includes('\\')) return;
      $(child).replaceWith(renderTex(child.data));
    });
  });
}

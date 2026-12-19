/**
 * Rich-HTML insertion for editors that enforce Trusted Types (Gmail signatures,
 * contenteditable rich text). `innerHTML` and `execCommand('insertHTML')` throw
 * on those pages, so the HTML is parsed here against an allowlist and the page
 * builds real DOM nodes with createElement/appendChild instead.
 */

export type RichNode =
  | { text: string }
  | { tag: string; attrs: Record<string, string>; children: RichNode[] };

export interface RichHtmlStats {
  nodes: number;
  images: number;
  links: number;
  droppedTags: string[];
  droppedAttrs: string[];
}

/** Tags an email signature or simple rich text needs. Anything else is unwrapped, not kept. */
export const ALLOWED_TAGS = new Set([
  'table', 'tbody', 'thead', 'tr', 'td', 'th', 'div', 'span', 'p', 'a', 'img', 'br',
  'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4',
]);
const VOID_TAGS = new Set(['img', 'br']);
const GLOBAL_ATTRS = new Set(['style', 'width', 'height', 'align', 'valign', 'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan']);
const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'title']),
  img: new Set(['src', 'alt']),
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body] ?? m;
  });
}

/** Only http(s) and mailto URLs survive; javascript:, data: and anything else is dropped. */
export function isSafeUrl(url: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(url.trim());
}

function parseAttrs(raw: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    out.push([m[1].toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')]);
  }
  return out;
}

/**
 * Parse HTML into an allowlisted node tree. No script or style content is kept,
 * comments are ignored, unknown tags are unwrapped (children kept, tag dropped).
 */
export function parseRichHtml(html: string): { nodes: RichNode[]; stats: RichHtmlStats } {
  const stats: RichHtmlStats = { nodes: 0, images: 0, links: 0, droppedTags: [], droppedAttrs: [] };
  type Elem = { tag: string; attrs: Record<string, string>; children: RichNode[] };
  const root: Elem = { tag: '#root', attrs: {}, children: [] };
  const stack: Elem[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[5] !== undefined) {
      const text = decodeEntities(m[5]);
      if (text.trim() !== '' || text.includes('\u00a0')) {
        stack[stack.length - 1].children.push({ text });
        stats.nodes++;
      }
      continue;
    }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag || stack[i].tag === `#unwrap:${tag}`) { stack.length = i; break; }
      }
      continue;
    }
    if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
      stats.droppedTags.push(tag);
      // Skip everything up to the matching close tag.
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = html.slice(tokenRe.lastIndex);
      const cm = closeRe.exec(rest);
      tokenRe.lastIndex = cm ? tokenRe.lastIndex + cm.index + cm[0].length : html.length;
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      stats.droppedTags.push(tag);
      if (!VOID_TAGS.has(tag) && m[4] !== '/') {
        const placeholder: Elem = { tag: `#unwrap:${tag}`, attrs: {}, children: [] };
        stack[stack.length - 1].children.push(placeholder);
        stack.push(placeholder);
      }
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const [name, value] of parseAttrs(m[3] ?? '')) {
      const allowed = GLOBAL_ATTRS.has(name) || TAG_ATTRS[tag]?.has(name);
      if (!allowed || name.startsWith('on')) { stats.droppedAttrs.push(`${tag}.${name}`); continue; }
      if ((name === 'href' || name === 'src') && !isSafeUrl(value)) { stats.droppedAttrs.push(`${tag}.${name}`); continue; }
      attrs[name] = value;
    }
    const node = { tag, attrs, children: [] as RichNode[] };
    stack[stack.length - 1].children.push(node);
    stats.nodes++;
    if (tag === 'img') stats.images++;
    if (tag === 'a') stats.links++;
    if (!VOID_TAGS.has(tag) && m[4] !== '/') stack.push(node);
  }
  return { nodes: unwrapRoot(root.children), stats };
}

/** Drop the placeholder nodes left by unwrapped unknown tags, keeping their children in place. */
function unwrapRoot(nodes: RichNode[]): RichNode[] {
  const out: RichNode[] = [];
  for (const n of nodes) {
    if ('text' in n) { out.push(n); continue; }
    if (n.tag.startsWith('#unwrap')) { out.push(...unwrapRoot(n.children)); continue; }
    out.push({ tag: n.tag, attrs: n.attrs, children: unwrapRoot(n.children) });
  }
  return out;
}

/**
 * Page-side builder: a self-contained JS expression that inserts the parsed tree
 * into the currently focused contenteditable, using DOM calls only (no HTML strings),
 * and returns JSON counts for verification.
 */
export function buildInsertScript(nodes: RichNode[]): string {
  return `(() => {
    const spec = ${JSON.stringify(nodes)};
    const el = document.activeElement;
    if (!el || !el.isContentEditable) return JSON.stringify({ inserted: false, reason: 'focused element is not contenteditable' });
    const make = n => {
      if ('text' in n) return document.createTextNode(n.text);
      const e = document.createElement(n.tag);
      for (const [k, v] of Object.entries(n.attrs || {})) {
        if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v);
      }
      for (const c of n.children) e.appendChild(make(c));
      return e;
    };
    while (el.firstChild) el.removeChild(el.firstChild);
    for (const n of spec) el.appendChild(make(n));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return JSON.stringify({
      inserted: true,
      images: el.querySelectorAll('img').length,
      links: el.querySelectorAll('a').length,
      text: el.innerText.slice(0, 200),
    });
  })()`;
}

/** Re-serialize the allowlisted tree to HTML, escaping text and attribute values. */
export function serializeRichNodes(nodes: RichNode[]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return nodes.map(n => {
    if ('text' in n) return esc(n.text);
    const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    if (VOID_TAGS.has(n.tag)) return `<${n.tag}${attrs}>`;
    return `<${n.tag}${attrs}>${serializeRichNodes(n.children)}</${n.tag}>`;
  }).join('');
}

/**
 * Page-side paste: clears the focused contenteditable, then dispatches a synthetic
 * `paste` event whose DataTransfer carries the sanitized HTML. The editor's own paste
 * handler does the insertion, so its change tracking and sanitizer stay in charge.
 * This is the technique upstream OpenCLI adapters use for rich editors.
 */
/** Plain text of the tree, for the text/plain payload (block tags get a line break). */
export function plainTextOf(nodes: RichNode[]): string {
  return nodes.map(n => {
    if ('text' in n) return n.text;
    const inner = plainTextOf(n.children);
    return ['td', 'th', 'div', 'p', 'li', 'tr', 'h1', 'h2', 'h3', 'h4'].includes(n.tag) ? inner + '\n' : inner;
  }).join('');
}

export function buildPasteScript(html: string, plain: string): string {
  return `(() => {
    const el = document.activeElement;
    if (!el || !el.isContentEditable) return JSON.stringify({ dispatched: false, reason: 'focused element is not contenteditable' });
    while (el.firstChild) el.removeChild(el.firstChild);
    const dt = new DataTransfer();
    dt.setData('text/html', ${JSON.stringify(html)});
    dt.setData('text/plain', ${JSON.stringify(plain)});
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    return JSON.stringify({
      dispatched: true,
      images: el.querySelectorAll('img').length,
      links: el.querySelectorAll('a').length,
      text: el.innerText.slice(0, 200),
    });
  })()`;
}

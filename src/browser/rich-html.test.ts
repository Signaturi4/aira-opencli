import { describe, expect, it } from 'vitest';
import { buildInsertScript, buildPasteScript, isSafeUrl, parseRichHtml, plainTextOf, serializeRichNodes, type RichNode } from './rich-html.js';

function tags(nodes: RichNode[]): string[] {
  const out: string[] = [];
  const walk = (ns: RichNode[]) => {
    for (const n of ns) {
      if ('tag' in n) { out.push(n.tag); walk(n.children); }
    }
  };
  walk(nodes);
  return out;
}

describe('parseRichHtml', () => {
  it('keeps allowlisted tables, images and links', () => {
    const { nodes, stats } = parseRichHtml(
      '<table><tr><td><img src="https://a.test/x.png" alt="X"></td><td><a href="https://b.test">B</a></td></tr></table>',
    );
    expect(tags(nodes)).toEqual(['table', 'tr', 'td', 'img', 'td', 'a']);
    expect(stats.images).toBe(1);
    expect(stats.links).toBe(1);
  });

  it('drops script, style and iframe content entirely', () => {
    const { nodes, stats } = parseRichHtml('<p>hi</p><script>evil()</script><style>x{}</style><iframe src="https://z.test"></iframe>');
    expect(tags(nodes)).toEqual(['p']);
    expect(stats.droppedTags).toEqual(expect.arrayContaining(['script', 'style', 'iframe']));
  });

  it('drops event handlers and unsafe URLs', () => {
    const { nodes, stats } = parseRichHtml('<img src="javascript:alert(1)" onerror="x()" alt="a"><a href="data:text/html,x">d</a>');
    const img = nodes[0] as { attrs: Record<string, string> };
    expect(img.attrs).toEqual({ alt: 'a' });
    expect(stats.droppedAttrs).toEqual(expect.arrayContaining(['img.src', 'img.onerror', 'a.href']));
  });

  it('unwraps unknown tags but keeps their text', () => {
    const { nodes } = parseRichHtml('<blink>keep <marquee>me</marquee></blink>');
    expect(tags(nodes)).toEqual([]);
    expect(nodes.map(n => ('text' in n ? n.text : '')).join('')).toBe('keep me');
  });

  it('decodes entities in text and attributes', () => {
    const { nodes } = parseRichHtml('<a href="https://c.test/?a=1&amp;b=2">Tom &amp; Jerry &#8212; &#x41;</a>');
    const a = nodes[0] as { attrs: Record<string, string>; children: RichNode[] };
    expect(a.attrs.href).toBe('https://c.test/?a=1&b=2');
    expect((a.children[0] as { text: string }).text).toBe('Tom & Jerry — A');
  });
});

describe('isSafeUrl', () => {
  it('allows http, https and mailto only', () => {
    expect(isSafeUrl('https://x.test')).toBe(true);
    expect(isSafeUrl('mailto:a@b.test')).toBe(true);
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,x')).toBe(false);
  });
});

describe('buildInsertScript', () => {
  it('uses DOM calls only, never HTML strings', () => {
    const script = buildInsertScript(parseRichHtml('<p>hi</p>').nodes);
    expect(script).toContain('createElement');
    expect(script).toContain('appendChild');
    expect(script).not.toMatch(/innerHTML|insertHTML|outerHTML/);
  });
});

describe('serializeRichNodes', () => {
  it('round-trips the allowlisted tree and escapes text and attributes', () => {
    const src = '<table><tr><td><img src="https://a.test/x.png?a=1&amp;b=2" alt="A &quot;q&quot;"></td><td><a href="mailto:a@b.test">Tom &amp; Jerry &lt;3</a></td></tr></table>';
    const once = parseRichHtml(src).nodes;
    const again = parseRichHtml(serializeRichNodes(once)).nodes;
    expect(again).toEqual(once);
    expect(serializeRichNodes(once)).not.toMatch(/<script/i);
  });
});

describe('buildPasteScript', () => {
  it('dispatches a paste event with DataTransfer and no HTML sinks', () => {
    const script = buildPasteScript('<p>hi</p>', 'hi');
    expect(script).toContain("new ClipboardEvent('paste'");
    expect(script).toContain("setData('text/html'");
    expect(script).not.toMatch(/innerHTML|insertHTML|outerHTML/);
  });
});

describe('plainTextOf', () => {
  it('keeps text in order and breaks lines after block tags', () => {
    expect(plainTextOf(parseRichHtml('<div>Artem</div><div>AIRA</div>').nodes)).toBe('Artem\nAIRA\n');
  });
});

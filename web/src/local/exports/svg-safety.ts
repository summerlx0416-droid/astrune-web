const NS = 'http://www.w3.org/2000/svg';
const allowed = new Set(['svg','g','defs','path','use','text','tspan','rect','line','ellipse','circle','polygon','polyline','style','desc','title','clipPath','mask','symbol','linearGradient','radialGradient','stop']);
/** Reject active content/external resources, and scope all glyph references per page. */
export function sanitizeNotationSvg(text: string, prefix = 'score_', trustedImages:ReadonlySet<string>=new Set()): string {
  if (typeof text !== 'string' || text.length > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(text) || !/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(prefix)) throw Error('谱面 SVG 无效。');
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml'), svg = parsed.documentElement;
  if (parsed.querySelector('parsererror') || svg.localName !== 'svg') throw Error('谱面 SVG 无效。');
  const nodes = [svg, ...svg.querySelectorAll('*')], ids = new Map<string, string>();
  if (nodes.length > 100000) throw Error('谱面 SVG 过于复杂。');
  for (const node of nodes) {
    if (node.namespaceURI !== NS || !allowed.has(node.localName)&&node.localName!=='image') throw Error('谱面包含不支持的元素。');
    if(node.localName==='image'){
      const links=[...node.attributes].filter(attribute=>attribute.localName==='href');
      if(links.length!==1||!trustedImages.has(links[0].value)||!links[0].value.startsWith('data:image/webp;base64,'))throw Error('谱面图片不在固定素材清单中。');
    }
    if (node.id) {if (ids.has(node.id) || !/^[-A-Za-z_][A-Za-z0-9_-]*$/.test(node.id)) throw Error('谱面包含无效引用。'); ids.set(node.id, prefix + node.id);}
  }
  const urls = (value: string) => value.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_all, _quote, target: string) => {
    if (!target.startsWith('#') || !ids.has(target.slice(1))) throw Error('谱面不允许外部资源。');
    return `url(#${ids.get(target.slice(1))})`;
  });
  const style = (value: string) => {
    const sheet = new CSSStyleSheet(); sheet.replaceSync(value);
    if (value.trim() && !sheet.cssRules.length) throw Error('谱面样式无效。');
    for (const item of sheet.cssRules) {
      if (item.type !== CSSRule.STYLE_RULE) throw Error('谱面不允许外部资源。');
      const rule = item as CSSStyleRule;
      if (/[\\]|:has\(/i.test(rule.selectorText)) throw Error('谱面样式无效。');
      rule.selectorText = rule.selectorText.replace(/#([-A-Za-z_][A-Za-z0-9_-]*)/g, (_match, id: string) => {if (!ids.has(id)) throw Error('谱面包含无效引用。'); return '#' + ids.get(id);});
      for (const property of rule.style) {
        const original = rule.style.getPropertyValue(property);
        if (/expression\(|https?:|data:|file:|@import|\\/i.test(original)) throw Error('谱面不允许外部资源。');
        rule.style.setProperty(property, urls(original), rule.style.getPropertyPriority(property));
      }
    }
    return [...sheet.cssRules].map(rule => rule.cssText).join('\n');
  };
  for (const node of nodes) {
    for (const attribute of [...node.attributes]) {
      if (/^on/i.test(attribute.localName)) throw Error('谱面不允许可执行内容。');
      if (attribute.localName === 'base' || attribute.namespaceURI && !['http://www.w3.org/1999/xlink','http://www.w3.org/2000/xmlns/','http://www.w3.org/XML/1998/namespace'].includes(attribute.namespaceURI)) throw Error('谱面不允许外部资源。');
      let value = attribute.value;
      if (attribute.localName === 'href'&&node.localName!=='image') {if (!value.startsWith('#') || !ids.has(value.slice(1))) throw Error('谱面不允许外部资源。'); value = '#' + ids.get(value.slice(1));}
      if (attribute.localName === 'style') {const declaration = style(`svg{${value}}`); value = declaration.slice(declaration.indexOf('{') + 1, declaration.lastIndexOf('}')).trim();}
      else if (attribute.localName !== 'href') value = urls(value);
      if (attribute.localName === 'id') value = ids.get(attribute.value)!;
      node.setAttributeNS(attribute.namespaceURI, attribute.name, value);
    }
    if (node.localName === 'style') node.textContent = style(node.textContent || '');
  }
  const viewBox = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (!viewBox || viewBox.length !== 4 || viewBox.some(value => !Number.isFinite(value)) || viewBox[2] <= 0 || viewBox[3] <= 0 || viewBox[2] > 100000 || viewBox[3] > 100000) throw Error('谱面页面尺寸无效。');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  return new XMLSerializer().serializeToString(svg);
}

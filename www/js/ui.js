// Small DOM helpers. All text goes through text nodes, never innerHTML.

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'circle']);

export function h(tag, attrs, ...children) {
  const svg = SVG_TAGS.has(tag);
  const node = svg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.setAttribute('class', value);
    else if (!svg && (key === 'value' || key === 'checked')) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  // `value` on <select> only sticks once the options exist.
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  if (tag === 'select' && attrs?.value !== undefined) node.value = attrs.value;
  return node;
}

/** Accepts "1.299,50", "1299,5" and "1299.50". Returns null for anything else. */
export function parseNum(text) {
  let value = String(text).replace(/\s/g, '');
  if (value.includes(',')) value = value.replace(/\./g, '').replace(',', '.');
  const n = Number(value);
  return value === '' || !Number.isFinite(n) ? null : n;
}

export function dateText(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return new Intl.DateTimeFormat('da-DK', opts).format(d);
}

// ---------- Toast and dialogs ----------

let toastTimer = null;
export function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 3200);
}

/**
 * In-page modal. `actions` are {label, value, kind}; resolves with the value,
 * or null when dismissed. `build(close)` may return extra content.
 */
export function dialog({ title, text, body, actions = [{ label: 'OK', value: true, kind: 'primary' }], onOpen }) {
  return new Promise((resolve) => {
    let result = null;
    const node = h('dialog', { class: 'dialog', 'aria-label': title });
    const close = (value) => { result = value; node.close(); };
    node.append(
      h('h2', {}, title),
      text ? h('p', {}, text) : '',
      typeof body === 'function' ? body(close) : body || '',
      h('div', { class: 'dialog-actions' }, actions.map((a) => h('button', {
        type: 'button', class: `btn ${a.kind || ''}`, onclick: () => close(a.value),
      }, a.label))),
    );
    node.addEventListener('close', () => { node.remove(); resolve(result); });
    document.body.append(node);
    node.showModal();
    onOpen?.(node);
  });
}

export const confirmDialog = (title, text, yes = 'Ja', kind = 'primary') => dialog({
  title, text, actions: [{ label: yes, value: true, kind }, { label: 'Annuller', value: false }],
});

export function bar(value, max, cls = '') {
  const fill = h('i');
  fill.style.width = `${max ? Math.min(100, (value / max) * 100) : 0}%`;
  return h('span', { class: `bar ${cls}` }, fill);
}

export function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'label' }, label), control, hint ? h('span', { class: 'hint' }, hint) : null);
}

export const select = (attrs, options) => h('select', attrs, options.map(([value, label]) => h('option', { value }, label)));

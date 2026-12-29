// Small DOM helpers. All text goes through text nodes, never innerHTML.

import { t, fmtDate, fmtNumber, decimalSeparator } from './i18n/index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'g', 'text', 'title']);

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

/**
 * Reads an amount typed with either decimal mark: "1.299,50", "1,299.50", "1299,5".
 * A lone separator before exactly three digits groups thousands when it is not the
 * locale's decimal mark. Returns null for anything else.
 */
export function parseNum(text) {
  let value = String(text).replace(/[\s'’]/g, '');
  const marks = value.match(/[.,]/g) || [];
  if (marks.length) {
    const last = Math.max(value.lastIndexOf('.'), value.lastIndexOf(','));
    const mark = value[last];
    const mixed = marks.some((m) => m !== mark);
    const grouping = !mixed && (marks.length > 1 || (value.length - last === 4 && mark !== decimalSeparator() && !/^-?0/.test(value)));
    value = grouping ? value.replace(/[.,]/g, '') : `${value.slice(0, last).replace(/[.,]/g, '')}.${value.slice(last + 1)}`;
  }
  const n = Number(value);
  return value === '' || !Number.isFinite(n) ? null : n;
}

/** An amount as it is put in an input field. */
export const amountText = (n) => fmtNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const dateText = fmtDate;

// ---------- Toast and dialogs ----------

let toastTimer = null;
export function toast(message) {
  const box = document.getElementById('toast');
  // A modal sheet covers the page, so the message has to be inside the topmost one to be seen.
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (box.parentNode !== host) host.append(box);
  box.textContent = message;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 3200);
}

/** The handle at the top of a sheet. Pulling it down far enough dismisses the sheet. */
function grabHandle(sheet, dismiss) {
  let from = null;
  const move = (e) => Math.max(0, e.clientY - from);
  const end = (e) => {
    if (from === null) return;
    const far = e.type === 'pointerup' && move(e) > 80;
    from = null;
    sheet.style.transform = '';
    if (far) dismiss();
  };
  return h('div', {
    class: 'grab', 'aria-hidden': 'true',
    onpointerdown: (e) => { from = e.clientY; e.target.setPointerCapture(e.pointerId); },
    onpointermove: (e) => { if (from !== null) sheet.style.transform = `translateY(${move(e)}px)`; },
    onpointerup: end,
    onpointercancel: end,
  });
}

/**
 * In-page modal. `actions` are {label, value, kind}; resolves with the value,
 * or null when dismissed. `build(close)` may return extra content.
 */
export function dialog({ title, text, body, actions = [{ label: t('common.ok'), value: true, kind: 'primary' }], onOpen }) {
  return new Promise((resolve) => {
    let result = null;
    const node = h('dialog', { class: 'dialog', 'aria-label': title });
    const close = (value) => { result = value; node.close(); };
    // Typed or chosen by the user, so not to be thrown away by a link from outside.
    for (const type of ['input', 'change']) node.addEventListener(type, () => { node.dataset.dirty = ''; });
    node.append(
      grabHandle(node, () => close(null)),
      h('h2', {}, title),
      text ? h('p', {}, text) : '',
      typeof body === 'function' ? body(close) : body || '',
      h('div', { class: 'dialog-actions' }, actions.map((a) => h('button', {
        type: 'button', class: `btn ${a.kind || ''}`, onclick: () => close(a.value),
      }, a.label))),
    );
    node.addEventListener('close', () => {
      const box = document.getElementById('toast');
      if (box && node.contains(box)) document.body.append(box);
      node.remove();
      resolve(result);
    });
    document.body.append(node);
    node.showModal();
    onOpen?.(node);
  });
}

/** Whether an open sheet holds input that has not been saved. */
export const hasUnsavedInput = () => !!document.querySelector('dialog[open][data-dirty]');

export const confirmDialog = (title, text, yes = t('common.yes'), kind = 'primary') => dialog({
  title, text, actions: [{ label: yes, value: true, kind }, { label: t('common.cancel'), value: false }],
});

export function bar(value, max, cls = '') {
  const fill = h('i');
  fill.style.width = `${max ? Math.min(100, (value / max) * 100) : 0}%`;
  return h('span', { class: `bar ${cls}` }, fill);
}

// Line icons on a 24 px grid.
const ICONS = {
  groceries: 'M4 9h16l-1.6 10.5H5.6zM8.5 9l3-5M15.5 9l-3-5M10 13v2.5M14 13v2.5',
  dining: 'M5 10h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M9 4v2.5M12.5 4v2.5',
  transport: 'M7 4h10a2 2 0 0 1 2 2v11H5V6a2 2 0 0 1 2-2zM5 11.5h14M8 17v2.5M16 17v2.5M8.5 14.5h.01M15.5 14.5h.01',
  shopping: 'M5.5 8h13l-1 12h-11zM9 10V7a3 3 0 0 1 6 0v3',
  fun: 'M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 7v2M14 11v2M14 15v2',
  travel: 'M3 6v13M3 15h18v4M21 15v-1a4 4 0 0 0-4-4h-6v5M7 9.5a1.5 1.5 0 1 0 .01 0',
  subs: 'M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1',
  transfer: 'M4 9h15l-4-4M20 15H5l4 4',
  fees: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 15l6-6M9.5 9.5h.01M14.5 14.5h.01',
  other: 'M6 12h.01M12 12h.01M18 12h.01',
  search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15.5 15.5L20 20',
  receipt: 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21zM9 8h6M9 12h6',
  trip: 'M4 8h16v12H4zM9 8V5h6v3M8 12v4M16 12v4',
  alert: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  hand: 'M5 19h4L19 9a2.8 2.8 0 0 0-4-4L5 15zM13.5 6.5l4 4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
};

export const icon = (name) => h('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: ICONS[name] ?? ICONS.other }));

/** What a list says when there is nothing in it. */
export const emptyState = (name, text) => h('div', { class: 'empty' }, icon(name), h('p', {}, text));

export function field(label, control, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'label' }, label), control, hint ? h('span', { class: 'hint' }, hint) : null);
}

export const select = (attrs, options) => h('select', attrs, options.map(([value, label]) => h('option', { value }, label)));

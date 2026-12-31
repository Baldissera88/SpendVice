// The goals page, the card on Home and the link on Insights.

import { h, dialog, confirmDialog, parseNum, field, select, amountText, bar, emptyState, fieldError } from '../ui.js';
import { CATEGORIES, categoryName } from '../categories.js';
import { t, tn, fmtDate, fmtNumber } from '../i18n/index.js';
import { isoDate, monthName } from '../dates.js';
import { budgetStatus } from '../totals.js';
import { can, proLock, requirePro } from '../pro.js';
import { progress, closestGoal, history, suggestLimit, saveGoal, deleteGoal, goalFor } from '../goals.js';
import { backLink, catGlyph, pendingNote, checkNote, proTag } from './common.js';
import { Sync } from '../sync/index.js';

const goalName = (goal) => (goal.kind === 'total' ? t('goal.everything') : categoryName(goal.category));
/** A card's heading has to say what it is about when read on its own: "Everything" does not. */
const goalHeading = (goal) => (goal.kind === 'total' ? t('ux.goal.total') : goalName(goal));
const day = (date) => fmtDate(date, { day: 'numeric', month: 'long' });

/** The colour of the meter, as for budgets: a warning from 80 %. */
function level(p) {
  const { level: name } = budgetStatus(p.spent, p.limit);
  return name === 'ok' ? '' : name;
}

/** One line on where the month is heading, and how to colour it. */
function paceLine(ctx, p) {
  const [text, tone] = p.status === 'passed' ? [t('goal.pace.passed', { date: day(p.date), amount: ctx.money(-p.left) }), 'over']
    : p.status === 'reached' ? [t('goal.pace.reached'), 'warn']
      : p.status === 'pace' ? [t('goal.pace.pace', { date: day(p.date) }), 'warn']
        : p.status === 'early' ? [t('goal.pace.early'), 'plain']
          : [t('goal.pace.ok'), 'ok'];
  return h('p', { class: `goal-pace ${tone}` }, text);
}

/** A monthly budget is already the limit on everything, so there is no second one to make. */
const budgetCovers = (ctx) => ctx.state.settings.monthBudget > 0;

/** Follows the link to the budget's field in Settings once that page is there. */
export function toBudget(tries = 20) {
  const input = document.querySelector('input[name=monthBudget]');
  if (input) input.focus();
  else if (tries) setTimeout(() => toBudget(tries - 1), 50);
}

function form(ctx, goal) {
  return dialog({
    title: goal ? t('goal.editTitle') : t('goal.newTitle'),
    actions: [{ label: t('common.cancel'), value: false }],
    body: (close) => {
      const free = (id) => !goalFor(ctx.state, id ? { kind: 'category', category: id } : { kind: 'total' }, goal?.id);
      const noTotal = budgetCovers(ctx) && goal?.kind !== 'total';
      const options = [['', t('goal.everything')], ...CATEGORIES.map((id) => [id, categoryName(id)])]
        .filter(([id]) => free(id) && (id || !noTotal));
      const value = goal ? goal.category ?? '' : options[0]?.[0] ?? '';
      const what = select({ name: 'what', value, onchange: () => suggest() }, options);
      const limit = h('input', { type: 'text', name: 'limit', inputmode: 'decimal', autocomplete: 'off', value: goal ? amountText(goal.limit) : '' });
      const note = h('input', { type: 'text', name: 'note', autocomplete: 'off', maxlength: 200, value: goal?.note ?? '' });
      const hint = h('div', { class: 'goal-suggest', 'aria-live': 'polite' });
      const subject = () => (what.value ? { kind: 'category', category: what.value } : { kind: 'total', category: null });

      function suggest() {
        const found = suggestLimit(ctx.state, subject());
        if (found.limit === null) {
          hint.replaceChildren(h('p', { class: 'muted small' }, t(`goal.suggest.${found.reason}`)));
          return;
        }
        hint.replaceChildren(
          h('p', { class: 'muted small' }, tn('goal.suggest.average', found.months, { amount: ctx.money(found.average) })),
          h('button', { type: 'button', class: 'btn small', onclick: () => {
            limit.value = amountText(found.limit);
            limit.dispatchEvent(new Event('input', { bubbles: true }));
          } },
            t('goal.suggest.use', { amount: ctx.money(found.limit) })));
      }
      suggest();

      return h('form', {
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          if (!requirePro(ctx, 'goals')) return;
          const amount = parseNum(limit.value);
          if (!(amount > 0)) { fieldError(limit, t('goal.needLimit')); return; }
          if (!saveGoal(ctx.state, goal?.id ?? null, { ...subject(), limit: amount, note: note.value })) { fieldError(what, t('goal.exists')); return; }
          close(true);
          await ctx.changed();
          // A goal saved from its form has no mark any more: what was typed there counts.
          if (goal?.check) await Sync.confirmBudget('goal', goal.id);
        },
      },
      field(t('goal.what'), what),
      noTotal ? h('p', { class: 'muted small ux-budget' }, t('ux.goal.hasBudget'), ' ',
        h('a', { href: '#settings', onclick: () => toBudget() }, t('ux.goal.editBudget'))) : null,
      field(t('goal.limit', { currency: ctx.home() }), limit),
      hint,
      field(t('goal.note'), note),
      h('button', { type: 'submit', class: 'btn primary big' }, t('common.save')),
      goal ? h('button', {
        type: 'button', class: 'btn danger big gap',
        onclick: async () => {
          if (!(await confirmDialog(t('goal.deleteTitle'), t('goal.deleteText'), t('common.delete'), 'danger'))) return;
          deleteGoal(ctx.state, goal.id);
          close(true);
          await ctx.changed();
        },
      }, t('goal.delete')) : null);
    },
  });
}

// The goals whose past months are unfolded, so that a redraw keeps them open.
const unfolded = new Set();

function past(ctx, goal) {
  const months = history(ctx.state, goal);
  if (!months.length) return null;
  const node = h('details', {
    class: 'goal-past', open: unfolded.has(goal.id),
    ontoggle: () => { if (node.open) unfolded.add(goal.id); else unfolded.delete(goal.id); },
  },
  h('summary', {}, tn('goal.kept', months.length, { kept: months.filter((m) => m.kept).length })),
  h('ul', {}, months.map((m) => h('li', { class: m.kept ? 'kept' : 'missed' },
    h('span', { class: 'goal-month' }, monthName(m.month)),
    h('span', { class: 'goal-verdict' }, t(m.kept ? 'goal.history.kept' : 'goal.history.missed')),
    h('span', { class: 'numbers' }, t('goal.history.amounts', { spent: ctx.money(m.spent), limit: ctx.money(m.limit) }))))),
  h('p', { class: 'muted small' }, t('goal.history.note')));
  return node;
}

function goalCard(ctx, goal) {
  const p = progress(ctx.state, goal);
  return h('section', { class: 'card goal' },
    h('div', { class: 'goal-head' },
      goal.kind === 'total' ? null : catGlyph(goal.category),
      h('h2', {}, goalHeading(goal)),
      h('button', {
        type: 'button', class: 'btn small quiet', 'aria-label': t('goal.editNamed', { name: goalName(goal) }),
        onclick: () => form(ctx, goal),
      }, t('common.edit'))),
    h('p', { class: 'goal-spent numbers' }, ctx.money(p.spent)),
    bar(p.spent, p.limit, level(p)),
    h('p', { class: 'goal-figures small' },
      h('span', {}, t('goal.used', { pct: fmtNumber(Math.floor(p.ratio * 100)), limit: ctx.money(p.limit) })),
      p.left >= 0 ? h('strong', {}, t('goal.left', { amount: ctx.money(p.left) })) : null),
    checkNote(ctx, 'goal', goal.check, goal.limit, { id: goal.id, onEdit: () => form(ctx, goal) }),
    paceLine(ctx, p),
    goal.note ? h('p', { class: 'muted small goal-note' }, goal.note) : null,
    pendingNote(p.pending),
    past(ctx, goal));
}

/** '#goals'. */
export function goalsView(ctx) {
  const head = [backLink('insights', t('nav.insights')), h('h1', {}, t('goal.title'))];
  if (!can(ctx.state, 'goals')) return h('div', {}, head, proLock(ctx, 'goals'));
  const { goals } = ctx.state;
  const full = !CATEGORIES.some((id) => !goalFor(ctx.state, { kind: 'category', category: id }))
    && (budgetCovers(ctx) || goalFor(ctx.state, { kind: 'total' }));
  return h('div', { class: 'goals' }, head,
    h('p', { class: 'muted small' }, t('goal.difference')),
    goals.length
      ? [h('p', { class: 'eyebrow goal-period' }, fmtDate(isoDate(), { month: 'long', year: 'numeric' })), goals.map((goal) => goalCard(ctx, goal))]
      : h('section', { class: 'card' }, emptyState('bolt', t('goal.empty'))),
    full ? null : h('button', { type: 'button', class: 'btn primary big', onclick: () => form(ctx, null) }, t('goal.add')));
}

/** The card on Home for the goal closest to its limit, or null. */
export function goalsCard(ctx) {
  if (!can(ctx.state, 'goals')) return null;
  const hit = closestGoal(ctx.state);
  if (!hit) return null;
  const { goal, progress: p } = hit;
  return h('a', { class: 'card link goal-home', href: '#goals' },
    h('p', { class: 'eyebrow' }, t('goal.card')),
    h('h2', {}, goalHeading(goal)),
    h('p', { class: 'goal-of numbers' }, t('goal.history.amounts', { spent: ctx.money(p.spent), limit: ctx.money(p.limit) })),
    bar(p.spent, p.limit, level(p)),
    // The card is a link: the line only, the answers are on the page it opens.
    checkNote(ctx, 'goal', goal.check, goal.limit),
    paceLine(ctx, p));
}

/** The link on Insights to '#goals'. */
export function goalsLink(ctx) {
  const count = can(ctx.state, 'goals') ? ctx.state.goals.length : 0;
  return h('a', { class: 'card link', href: '#goals' },
    h('h2', {}, t('goal.title'), proTag(ctx, 'goals')),
    h('p', { class: 'muted small' }, count ? tn('goal.summary', count) : t('goal.hint')));
}

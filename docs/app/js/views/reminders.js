// The reminder settings on the Subscriptions page.

import { h, toast, field, select } from '../ui.js';
import { t, tn } from '../i18n/index.js';
import { Spend } from '../native.js';
import { can, proLock } from '../pro.js';
import { REMINDER_DAYS } from '../store.js';
import { channelBlocked } from '../reminders.js';
import { isWeb } from '../platform.js';

async function allow(ctx) {
  ctx.status.alerts = (await Spend.requestAlerts()).alerts;
  if (!ctx.status.alerts) toast(t('reminder.stillBlocked'));
}

/** The section below the list of subscriptions. */
export function reminderSection(ctx) {
  // Only a phone posts reminders.
  if (isWeb()) return null;
  if (!can(ctx.state, 'reminders')) return proLock(ctx, 'reminders');
  const settings = ctx.state.reminders;
  const { alerts } = ctx.status;
  const blocked = channelBlocked();

  const on = h('input', {
    type: 'checkbox', name: 'reminders', checked: settings.on,
    onchange: async () => {
      settings.on = on.checked;
      if (on.checked && !ctx.status.alerts) await allow(ctx);
      await ctx.changed();
    },
  });
  const days = select({ name: 'daysBefore', value: String(settings.daysBefore), 'aria-label': t('reminder.days') },
    REMINDER_DAYS.map((n) => [String(n), tn('reminder.dayChoice', n)]));
  days.addEventListener('change', async () => {
    settings.daysBefore = Number(days.value);
    await ctx.changed();
  });

  let state = t('reminder.stateOff');
  if (settings.on) {
    state = !alerts ? t('reminder.stateNoPermission') : blocked ? t('reminder.stateChannel') : t('reminder.stateOn');
  }
  const works = settings.on && alerts && !blocked;

  return h('section', { class: 'card reminder-card' },
    h('h2', {}, t('reminder.title')),
    h('p', { class: 'muted small' }, t('reminder.intro')),
    // Offered, never on by itself: what the lock screen will show comes first.
    settings.on ? null : h('div', { class: 'reminder-offer' },
      h('p', {}, t('reminder.offer')),
      h('p', { class: 'small' }, t('reminder.privacy')),
      h('button', {
        type: 'button', class: 'btn primary big', 'data-turn-on': '',
        onclick: async () => {
          settings.on = true;
          if (!ctx.status.alerts) await allow(ctx);
          await ctx.changed();
        },
      }, t('reminder.turnOn'))),
    // Until they are on, the button above is the one way in.
    settings.on ? h('label', { class: 'choice' },
      on, h('span', {}, h('strong', {}, t('reminder.toggle')), h('small', {}, t('reminder.toggleHint')))) : null,
    h('p', { class: `state ${works ? 'on' : 'off'}`, role: 'status' }, state),
    settings.on && !alerts ? h('button', {
      type: 'button', class: 'btn primary', onclick: async () => { await allow(ctx); await ctx.changed(); },
    }, t('reminder.allow')) : null,
    settings.on && (!alerts || blocked) ? h('button', {
      type: 'button', class: 'btn', onclick: () => Spend.openAppSettings(),
    }, t('reminder.openSettings')) : null,
    settings.on ? field(t('reminder.days'), days, t('reminder.yearly')) : null,
    h('p', { class: 'muted small' }, t('reminder.estimate')),
    settings.on ? h('p', { class: 'muted small' }, t('reminder.privacy')) : null,
  );
}

/** A control in the unfolded part of one subscription (`sub` from findSubscriptions), or null. */
export function reminderToggle(ctx, sub) {
  const settings = ctx.state.reminders;
  if (isWeb() || !can(ctx.state, 'reminders') || !settings.on || sub.cancelled) return null;
  const box = h('input', {
    type: 'checkbox', name: 'remind', 'data-shop': sub.key, checked: !settings.off.includes(sub.key),
    onchange: async () => {
      settings.off = settings.off.filter((key) => key !== sub.key);
      if (!box.checked) settings.off.push(sub.key);
      // A shop may have two subscriptions: they share the choice.
      for (const other of document.querySelectorAll('input[name=remind]')) {
        if (other.dataset.shop === sub.key) other.checked = box.checked;
      }
      // No redraw, which would fold the subscription up again.
      await ctx.save();
      await ctx.sync();
    },
  });
  return h('label', { class: 'choice reminder-choice' },
    box, h('span', {}, t('reminder.sub')));
}

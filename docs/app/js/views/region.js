// The home currency picker, shared by setup and settings.

import { toast, confirmDialog, select } from '../ui.js';
import { CURRENCIES, hasRates } from '../money.js';
import { ensureRates } from '../rates.js';
import { isoDate } from '../dates.js';
import { changeHome, losesAmounts } from '../home-currency.js';
import { t, currencyName, locale } from '../i18n/index.js';

export const noRatesHint = (ctx) => (hasRates(ctx.home(), ctx.state.rates) ? null : t('settings.noRates', { currency: ctx.home() }));

async function switchHome(ctx, code) {
  // Without reference rates nothing can be converted, which is worth a warning even with nothing to lose.
  let warning = null;
  if (!hasRates(code, ctx.state.rates)) warning = t('settings.changeHomeNoRates', { currency: code });
  else if (losesAmounts(ctx.state)) warning = t('settings.changeHomeText');
  if (warning && !(await confirmDialog(t('settings.changeHomeTitle', { currency: code }), warning, t('settings.changeHomeYes'), 'danger'))) {
    ctx.render();
    return;
  }
  // Collect what is waiting first, so that it is recalculated with the rest.
  await ctx.sync();
  await ensureRates(ctx.state.rates, code, [isoDate()]);
  const { budgetsKept } = changeHome(ctx.state, code);
  await ctx.changed();
  if (budgetsKept) toast(t('settings.checkBudgets'));
}

export function homePicker(ctx) {
  const options = [...new Set([ctx.home(), ...CURRENCIES])]
    .map((code) => [code, `${code} – ${currencyName(code)}`])
    .sort((a, b) => a[0].localeCompare(b[0], locale()));
  const picker = select({ name: 'home', value: ctx.home() }, options);
  picker.addEventListener('change', () => switchHome(ctx, picker.value));
  return picker;
}

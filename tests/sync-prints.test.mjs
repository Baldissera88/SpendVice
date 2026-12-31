// Which notification texts are their own, and how close in time two phones must have got one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, samePrint, tellsApart } from '../www/js/prints.js';

const OWN = {
  da: ['Du har betalt 42,50 kr hos Lyng Bageri kl. 14.32', 'Købt 29.12.2026 hos Lyng Bageri 42,50 kr',
    '42,50 kr hos Lyng Bageri d. 29/12', 'Hævet 500 kr den 29. december', '42,50 kr. Saldo: 1.234,56 kr.',
    '42,50 kr. Til rådighed 900,00', 'Lyng Bageri 42,50 DKK 14:32'],
  de: ['Zahlung 4,20 € um 14.32 Uhr', 'Zahlung 4,20 € am 29.12.', 'Lyng Bageri 4,20 EUR, neuer Kontostand 812,10 EUR',
    '4,20 € am 29. Dezember', 'Umsatz 4,20 EUR vom 29.12.26'],
  en: ['You paid £4.20 at 2:30 PM', 'You paid £4.20 on 29 Dec', 'Card used Dec 29, $4.20', '$4.20 at Lyng Bageri. Balance: $95.80',
    '€4.20 spent on 12/29/2026', 'Payment of 4.20 EUR on 2026-12-29', 'Available £95.80 after £4.20'],
  es: ['Has pagado 4,20 € a las 14:32', 'Compra de 4,20 € el 29/12', 'Pago 4,20 EUR, 29 de diciembre', '4,20 €. Saldo disponible: 95,80 €'],
  fr: ['Paiement de 4,20 € à 14h32', 'Paiement de 4,20 € le 29/12', '4,20 € le 29 décembre', 'Achat 4,20 €. Solde : 95,80 €'],
  nb: ['Du betalte 42,50 kr kl 14.32', '42,50 kr 29.12.2026', '42,50 kr. Saldo kr 1 234,56', '42,50 kr den 29. desember'],
  sv: ['Du betalade 42,50 kr klockan 14.32', '42,50 kr 2026-12-29', '42,50 kr. Tillgängligt 1 234,56 kr', '42,50 kr den 29 december'],
  zh: ['支付¥42.50，时间：14:32', '12月29日消费42.50元', '您消费42.50元，余额1,000.00元', '14点32分支付¥42.50', '消費 $42.50，餘額 $95.80'],
};

const COULD_REPEAT = {
  da: ['Du har betalt 42,50 kr hos Lyng Bageri', 'Lyng Bageri 42,50 kr med kort ••1234', 'Du har hævet 500 kr',
    '12,00 EUR (89,40 DKK) hos Lyng Bageri', '42,50 kr heraf gebyr 1,00 kr', 'Se din saldo i appen. 42,50 kr'],
  de: ['Zahlung 4,20 € bei Lyng Bageri', 'Zahlung 14.32 EUR', 'Kaffee à 14.32 €', 'Kontostand in der App ansehen: 4,20 €'],
  en: ['You paid £4.20 at Lyng Bageri', 'Lyng Bageri $4.20 with Visa ••1234', 'DKK 14.32 spent', 'Coffee at 14.32 EUR',
    'You may 3x your points on $4.20', '£4.20 at 7-Eleven, open 24/7', 'Card expires 05/27. You paid $4.20'],
  es: ['Has pagado 4,20 € en Lyng Bageri', 'Compra de 14,32 € con tu tarjeta'],
  fr: ['Paiement de 4,20 € chez Lyng Bageri', 'Paiement de 14.32 € avec votre carte'],
  nb: ['Du betalte 42,50 kr hos Lyng Bageri', 'Kjøp 14.32 kr'],
  sv: ['Du betalade 42,50 kr hos Lyng Bageri', 'Köp 14.32 kr'],
  zh: ['您在Lyng Bageri消费42.50元', '支付成功¥42.50', '尾号1234消费42.50元'],
};

test('a time, a date or a balance makes a text its own, in the app\'s languages', () => {
  for (const [language, texts] of Object.entries(OWN)) {
    for (const text of texts) assert.equal(tellsApart(text), true, `${language}: ${text}`);
  }
  for (const [language, texts] of Object.entries(COULD_REPEAT)) {
    for (const text of texts) assert.equal(tellsApart(text), false, `${language}: ${text}`);
  }
});

const at = Date.parse('2026-12-29T09:00:00Z');
const print = (minutes, over = {}) => fingerprint({
  pkg: 'com.example.bank', appLabel: 'Eksempel Bank', title: 'Kort', text: '42,50 kr Lyng Bageri', postedAt: at + minutes * 60_000, ...over,
});

test('the mark is kept with the fingerprint and sets the window', () => {
  const same = (minutes, over) => samePrint(print(0, over), print(minutes, over));
  assert.ok(same(10) && !same(11));
  const wallet = { pkg: 'com.google.android.apps.walletnfcrel', appLabel: 'Google Wallet' };
  assert.match(print(0, wallet), /\.w$/);
  assert.ok(same(5, wallet) && !same(6, wallet));
  const own = { text: '42,50 kr Lyng Bageri kl. 09.00' };
  assert.match(print(0, own), /\.u$/);
  assert.ok(same(24 * 60, own) && !same(24 * 60 + 1, own));
  // Noted before there were marks: it counts as a text that could repeat.
  const bare = (p) => p.replace(/\.[uw]$/, '');
  assert.ok(samePrint(bare(print(0, own)), print(10, own)));
  assert.ok(!samePrint(bare(print(0, own)), print(45, own)));
});

// The text of unsupported.html in the phone's language. ES5 only: an old WebView runs it.
(function () {
  var texts = {
    da: [
      'SpendVice kræver en opdatering',
      'SpendVice kræver en nyere version af “Android System WebView”, den del af Android, der viser appen.',
      'Opdater Android System WebView (i Google Play eller telefonens app-butik), og åbn så SpendVice igen.',
      'Dine køb på denne telefon bliver ikke berørt.',
      'Prøv igen'
    ],
    sv: [
      'SpendVice behöver en uppdatering',
      'SpendVice behöver en nyare version av “Android System WebView”, den del av Android som visar appen.',
      'Uppdatera Android System WebView (i Google Play eller telefonens appbutik) och öppna sedan SpendVice igen.',
      'Dina köp på den här telefonen påverkas inte.',
      'Försök igen'
    ],
    nb: [
      'SpendVice trenger en oppdatering',
      'SpendVice trenger en nyere versjon av “Android System WebView”, den delen av Android som viser appen.',
      'Oppdater Android System WebView (i Google Play eller telefonens appbutikk), og åpne så SpendVice igjen.',
      'Kjøpene dine på denne telefonen blir ikke berørt.',
      'Prøv igjen'
    ],
    de: [
      'SpendVice braucht ein Update',
      'SpendVice braucht eine neuere Version von „Android System WebView“, dem Teil von Android, der die App anzeigt.',
      'Aktualisiere Android System WebView (in Google Play oder im App-Store deines Handys) und öffne dann SpendVice erneut.',
      'Deine Käufe auf diesem Telefon sind davon nicht betroffen.',
      'Erneut versuchen'
    ],
    es: [
      'SpendVice necesita una actualización',
      'SpendVice necesita una versión más reciente de «Android System WebView», la parte de Android que muestra la aplicación.',
      'Actualiza Android System WebView (en Google Play o en la tienda de aplicaciones de tu teléfono) y vuelve a abrir SpendVice.',
      'Tus compras en este teléfono no se ven afectadas.',
      'Volver a intentarlo'
    ],
    fr: [
      'SpendVice a besoin d’une mise à jour',
      'SpendVice a besoin d’une version plus récente d’« Android System WebView », le composant d’Android qui affiche l’application.',
      'Mettez à jour Android System WebView (dans Google Play ou la boutique d’applications de votre téléphone), puis rouvrez SpendVice.',
      'Vos achats sur ce téléphone ne sont pas touchés.',
      'Réessayer'
    ],
    zh: [
      'SpendVice 需要更新',
      'SpendVice 需要更新版本的“Android System WebView”，即 Android 中用来显示应用的组件。',
      '请在 Google Play 或手机的应用商店中更新 Android System WebView，然后重新打开 SpendVice。',
      '这部手机上的消费记录不受影响。',
      '重试'
    ]
  };
  // The published web edition runs in a browser: there is no Android WebView to speak of. The app
  // itself is served from "localhost".
  var host = location.hostname;
  if (host && host !== 'localhost' && host !== '127.0.0.1') {
    texts = {
      en: ['SpendVice needs a newer browser', 'This browser is too old to show SpendVice.',
        'Update your browser, or open SpendVice in a current one.', 'What is saved in this browser is not affected.', 'Try again'],
      da: ['SpendVice kræver en nyere browser', 'Denne browser er for gammel til at vise SpendVice.',
        'Opdater din browser, eller åbn SpendVice i en nyere.', 'Det, der er gemt i denne browser, bliver ikke berørt.', 'Prøv igen'],
      sv: ['SpendVice behöver en nyare webbläsare', 'Den här webbläsaren är för gammal för att visa SpendVice.',
        'Uppdatera webbläsaren eller öppna SpendVice i en nyare.', 'Det som är sparat i den här webbläsaren påverkas inte.', 'Försök igen'],
      nb: ['SpendVice trenger en nyere nettleser', 'Denne nettleseren er for gammel til å vise SpendVice.',
        'Oppdater nettleseren, eller åpne SpendVice i en nyere.', 'Det som er lagret i denne nettleseren blir ikke berørt.', 'Prøv igjen'],
      de: ['SpendVice braucht einen neueren Browser', 'Dieser Browser ist zu alt, um SpendVice anzuzeigen.',
        'Aktualisiere deinen Browser oder öffne SpendVice in einem aktuellen.', 'Was in diesem Browser gespeichert ist, bleibt unberührt.', 'Erneut versuchen'],
      es: ['SpendVice necesita un navegador más reciente', 'Este navegador es demasiado antiguo para mostrar SpendVice.',
        'Actualiza el navegador o abre SpendVice en uno actual.', 'Lo guardado en este navegador no se ve afectado.', 'Volver a intentarlo'],
      fr: ['SpendVice a besoin d’un navigateur plus récent', 'Ce navigateur est trop ancien pour afficher SpendVice.',
        'Mettez votre navigateur à jour, ou ouvrez SpendVice dans un navigateur récent.', 'Ce qui est enregistré dans ce navigateur n’est pas touché.', 'Réessayer'],
      zh: ['SpendVice 需要更新版本的浏览器', '此浏览器版本过旧，无法显示 SpendVice。',
        '请更新浏览器，或在较新的浏览器中打开 SpendVice。', '此浏览器中保存的内容不受影响。', '重试']
    };
  }
  var code = String(navigator.language || 'en').toLowerCase().split(/[-_]/)[0];
  // Norwegian is reported as "no", "nb" or "nn".
  if (code === 'no' || code === 'nn') code = 'nb';
  // English is what the page already says, unless it was swapped for the browser's words.
  if (!texts.hasOwnProperty(code)) code = 'en';
  if (!texts.hasOwnProperty(code)) return;
  var ids = ['title', 'why', 'how', 'safe', 'retry'];
  for (var i = 0; i < ids.length; i++) document.getElementById(ids[i]).textContent = texts[code][i];
  document.documentElement.lang = code;
}());

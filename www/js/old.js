// Nothing of the app runs inside another page's frame, where its buttons could be clicked blind.
// Stopping the load keeps the app's own script from ever being read. ES5 only.
(function () {
  if (window.top === window) return;
  window.stop();
  document.documentElement.textContent = '';
}());

// Runs before the app. A WebView the app cannot run in gets a page that says what to do instead of
// a blank screen. Capacitor checks the version too (capacitor.config.json). ES5 only.
// Only what the app cannot start without is asked for: a phone that cannot update its WebView must
// still get at its purchases. Every engine that has structuredClone (Chrome 98) reads the syntax too.
(function () {
  var works = false;
  try {
    works = !!(Object.hasOwn && window.structuredClone && [].findLastIndex && [].at);
  } catch (error) {
    works = false;
  }
  if (!works) location.replace('unsupported.html');
}());

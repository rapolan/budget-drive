/*
 * No flash on reload (docs/ARCHITECTURE.md section 100): puts the page in dark
 * mode before its first paint, while the app itself is still loading. Only
 * light or dark; src/utils/myLook.ts takes over as soon as it runs, and
 * lookStart.test.ts holds the two to the same answer.
 *
 * A file and not an inline script because the site's Content-Security-Policy
 * allows only its own files (frontend/Caddyfile).
 */
(function () {
  var mode = null;
  try {
    var person = localStorage.getItem('auth_token') !== null && localStorage.getItem('my_look_last_person');
    mode = person && JSON.parse(localStorage.getItem('my_look:' + person)).mode;
  } catch (e) {
    // blocked storage or a bad value: the device's setting
  }
  if (mode !== 'light' && mode !== 'dark') {
    mode = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.classList.toggle('dark', mode === 'dark');
})();

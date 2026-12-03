// Runs `resources/js/preferences.js` against a stand-in for Craft 6's preferences page.
//
// The page is what Craft's UI nodes render for it (`UserPreferencesViewModel`, through
// `TabNode.vue`, `FieldNode.vue`, `ChoiceControl.vue` and `TemplateContentNode.vue`), as
// far as the script reaches: the General tab's field group with the Theme field and the
// box holding the hook's output. The fragment mirrors what `_prefs.twig` renders. If
// either drifts, update it here alongside.
//
// Craft's elements get no `name` attribute here, as in the browser: Vue sets it as a
// property, which they don't reflect. The native radios do carry it.

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const script = readFileSync(new URL('../../resources/js/preferences.js', import.meta.url), 'utf8');

function fragment({light = 'inherit', dark = 'inherit', contrast = false, canChoose = true} = {}) {
  const select = (scheme, value, options) => `
    <craft-select data-cast-field="${scheme}">
      <label slot="label" for="cast-${scheme}">${scheme}</label>
      <select slot="input" id="cast-${scheme}" data-cast-scheme="${scheme}">
        ${options.map((o) => `<option value="${o}" ${o === value ? 'selected' : ''}>${o}</option>`).join('')}
      </select>
    </craft-select>`;

  return `
    <craft-field-group id="cast-prefs">
      ${canChoose ? select('light', light, ['inherit', '', 'stone']) : ''}
      ${canChoose ? select('dark', dark, ['inherit', '', 'stone', 'dim']) : ''}
      ${canChoose ? '<craft-select-color data-cast-field="button" id="cast-button"></craft-select-color>' : ''}
      <craft-checkbox-group id="cast-contrast-field">
        <craft-checkbox>
          <input slot="input" type="checkbox" id="cast-contrast" ${contrast ? 'checked' : ''}>
        </craft-checkbox>
      </craft-checkbox-group>
    </craft-field-group>`;
}

function page({
  theme = 'system',
  withTheme = true,
  buttonDefault = '',
  canChoose = true,
  mounted = true,
} = {}) {
  const radios = ['light', 'dark', 'system']
    .map((v) => `<div><craft-radio><input slot="input" type="radio" name="theme" value="${v}" ${v === theme ? 'checked' : ''}></craft-radio></div>`)
    .join('');

  const general = () => `
    <craft-field-group id="general">
      <craft-field id="ui-timeZone"><craft-combobox slot="input"></craft-combobox></craft-field>
      ${
        withTheme
          ? `<craft-field id="ui-theme"><craft-radio-group slot="input" appearance="buttons">${radios}</craft-radio-group></craft-field>`
          : ''
      }
      <div id="hook" class="width-100" data-ui-node="prefs-hook">${fragment({canChoose})}</div>
    </craft-field-group>`;

  const dom = new JSDOM(
    `<!doctype html><html><body>
      <section id="ui-tab-general" data-ui-tab="general">${mounted ? general() : ''}</section>
    </body></html>`,
    {runScripts: 'outside-only'}
  );

  const {window} = dom;
  const saves = [];

  window.fetch = (url, options) => {
    saves.push({url, headers: options.headers, body: JSON.parse(options.body)});
    return Promise.resolve({ok: true});
  };

  window.eval(script);

  const run = () =>
    window.CastPreferences({
      url: '/actions/cast/preferences',
      token: 'csrf',
      defaults: {light: '', dark: 'dim'},
      craftTheme: theme,
      buttonDefault,
      buttonHandles: {'#dc2626': 'red'},
    });

  // Craft re-rendering the fragment: a fresh copy in the hook's container, then the
  // script runs again.
  const rerender = (state) => {
    window.document.getElementById('hook').innerHTML = fragment(state);
    run();
  };

  // Vue mounting the page after the script has run.
  const mount = () => {
    window.document.getElementById('ui-tab-general').innerHTML = general();
  };

  run();

  return {window, document: window.document, html: window.document.documentElement, saves, rerender, mount};
}

function change(window, el, value) {
  if (el.type === 'checkbox' || el.type === 'radio') {
    el.checked = value;
  } else {
    el.value = value;
  }

  el.dispatchEvent(new window.Event('change', {bubbles: true}));
}

const ids = (nodes) => Array.from(nodes, (n) => n.id || n.getAttribute('data-cast-field') || n.localName);

test('leaves every field where Craft renders the hook, under Theme', () => {
  const {document} = page();

  assert.deepEqual(ids(document.getElementById('general').children), ['ui-timeZone', 'ui-theme', 'hook']);
  assert.deepEqual(ids(document.getElementById('cast-prefs').children), ['light', 'dark', 'cast-button', 'cast-contrast-field']);
  assert.equal(document.getElementById('ui-theme').className, '', "Craft's field is left alone");
});

test('shows both appearances under System', () => {
  const {document} = page({theme: 'system'});

  for (const el of document.querySelectorAll('[data-cast-field]')) {
    assert.equal(el.style.display, '');
  }
});

test('shows only the appearance Theme can use', () => {
  const {document} = page({theme: 'dark'});

  assert.equal(document.querySelector('[data-cast-field="light"]').style.display, 'none');
  assert.equal(document.querySelector('[data-cast-field="dark"]').style.display, '');
  assert.equal(document.getElementById('cast-button').style.display, '', 'the button colour applies in either mode');
});

test('follows Theme as it changes, before saving', () => {
  const {window, document, saves} = page({theme: 'dark'});

  change(window, document.querySelector('input[name="theme"][value="light"]'), true);

  assert.equal(document.querySelector('[data-cast-field="light"]').style.display, '');
  assert.equal(document.querySelector('[data-cast-field="dark"]').style.display, 'none');
  assert.equal(saves.length, 0, "Theme is Craft's to save");
});

test('an appearance change repaints and saves', () => {
  const {window, document, html, saves} = page();

  change(window, document.getElementById('cast-dark'), 'stone');

  assert.equal(html.dataset.castDark, 'stone');
  assert.deepEqual(saves.at(-1).body, {dark: 'stone'});
  assert.equal(saves.at(-1).url, '/actions/cast/preferences');
  assert.equal(saves.at(-1).headers['X-CSRF-TOKEN'], 'csrf');
});

test("Site default applies the site's appearance, and Craft default clears it", () => {
  const {window, document, html, saves} = page();
  const dark = document.getElementById('cast-dark');

  change(window, dark, 'inherit');
  assert.equal(html.dataset.castDark, 'dim');
  assert.deepEqual(saves.at(-1).body, {dark: 'inherit'});

  change(window, dark, '');
  assert.equal(html.dataset.castDark, undefined);
  assert.deepEqual(saves.at(-1).body, {dark: ''});
});

test('the contrast switch repaints and saves', () => {
  const {window, document, html, saves} = page();
  const contrast = document.getElementById('cast-contrast');

  change(window, contrast, true);
  assert.equal(html.dataset.castContrast, 'more');
  assert.deepEqual(saves.at(-1).body, {highContrast: true});

  change(window, contrast, false);
  assert.equal(html.dataset.castContrast, undefined);
  assert.deepEqual(saves.at(-1).body, {highContrast: false});
});

test('a re-render leaves one copy of each field', () => {
  const {document, rerender} = page();

  rerender();
  rerender();

  assert.equal(document.querySelectorAll('[data-cast-field="dark"]').length, 1);
  assert.equal(document.querySelectorAll('#cast-contrast-field').length, 1);
});

test("a re-render's fields are the ones that respond", () => {
  const {window, document, html, saves, rerender} = page({theme: 'system'});

  rerender({dark: 'stone'});

  change(window, document.getElementById('cast-dark'), 'dim');
  assert.equal(html.dataset.castDark, 'dim');
  assert.deepEqual(saves.at(-1).body, {dark: 'dim'});

  // One Theme listener after three runs, acting on the newest fields.
  change(window, document.querySelector('input[name="theme"][value="light"]'), true);
  assert.equal(document.querySelector('[data-cast-field="dark"]').style.display, 'none');
});

test('running twice on the same render binds once', () => {
  const {window, document, saves} = page();

  window.CastPreferences({url: '/x', token: 't', defaults: {light: '', dark: ''}, craftTheme: 'system'});
  change(window, document.getElementById('cast-dark'), 'stone');

  assert.equal(saves.length, 1);
});

test("without Craft's Theme radios, the appearances keep the saved Theme's", () => {
  const {document} = page({withTheme: false, theme: 'light'});

  assert.equal(document.querySelector('[data-cast-field="light"]').style.display, '');
  assert.equal(document.querySelector('[data-cast-field="dark"]').style.display, 'none');
});

test('a button colour repaints and saves', () => {
  const {window, document, html, saves} = page();

  change(window, document.getElementById('cast-button'), 'red');

  assert.equal(html.dataset.castButton, 'red');
  assert.deepEqual(saves.at(-1).body, {buttonColor: 'red'});
});

test("Craft's blue follows the site default while that's Craft's own", () => {
  const {window, document, html, saves} = page();

  change(window, document.getElementById('cast-button'), 'red');
  change(window, document.getElementById('cast-button'), 'blue');

  assert.equal(html.dataset.castButton, undefined);
  assert.deepEqual(saves.at(-1).body, {buttonColor: 'inherit'});
});

test("with a site default colour, it follows the site and blue pins Craft's", () => {
  const {window, document, html, saves} = page({buttonDefault: 'teal'});
  const button = document.getElementById('cast-button');

  change(window, button, 'teal');
  assert.equal(html.dataset.castButton, 'teal');
  assert.deepEqual(saves.at(-1).body, {buttonColor: 'inherit'});

  change(window, button, 'blue');
  assert.equal(html.dataset.castButton, undefined);
  assert.deepEqual(saves.at(-1).body, {buttonColor: ''});
});

test("a re-render's button colour is the one that responds", () => {
  const {window, document, html, saves, rerender} = page();

  rerender();
  change(window, document.getElementById('cast-button'), 'pink');

  assert.equal(document.querySelectorAll('#cast-button').length, 1);
  assert.equal(html.dataset.castButton, 'pink');
  assert.deepEqual(saves.at(-1).body, {buttonColor: 'pink'});
});

test('Craft Red, picked by its hex, is stored and stamped as red', () => {
  const {window, document, html, saves} = page();

  change(window, document.getElementById('cast-button'), '#dc2626');

  assert.equal(html.dataset.castButton, 'red');
  assert.deepEqual(saves.at(-1).body, {buttonColor: 'red'});
});

test('Craft Red as the site default is followed, not pinned', () => {
  const {window, document, saves} = page({buttonDefault: 'red'});

  change(window, document.getElementById('cast-button'), '#dc2626');

  assert.deepEqual(saves.at(-1).body, {buttonColor: 'inherit'});
});

test('with only the contrast switch, it still saves', () => {
  const {window, document, html, saves} = page({canChoose: false});

  assert.deepEqual(ids(document.getElementById('cast-prefs').children), ['cast-contrast-field']);

  change(window, document.getElementById('cast-contrast'), true);
  assert.equal(html.dataset.castContrast, 'more');
  assert.deepEqual(saves.at(-1).body, {highContrast: true});
});

// MutationObserver callbacks run as microtasks.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('waits for Craft to mount the page, then binds the fields', async () => {
  const {document, saves, window, html, mount} = page({mounted: false});

  assert.equal(document.getElementById('cast-prefs'), null);

  mount();
  await settle();

  change(window, document.getElementById('cast-dark'), 'stone');
  assert.equal(html.dataset.castDark, 'stone');
  assert.equal(saves.length, 1);
});

test("a fresh render from Craft is bound without the script being called again", async () => {
  const {window, document, html, saves} = page();

  document.getElementById('hook').innerHTML = fragment({dark: 'stone'});
  await settle();

  assert.equal(document.querySelectorAll('[data-cast-field="dark"]').length, 1);
  change(window, document.getElementById('cast-dark'), 'dim');
  assert.equal(html.dataset.castDark, 'dim');
  assert.deepEqual(saves.at(-1).body, {dark: 'dim'});
});

test('stops watching once the page has gone', async () => {
  const {window, document} = page();

  assert.ok(window.CastPreferencesObserver);

  document.body.innerHTML = '<main></main>';
  await settle();

  assert.equal(window.CastPreferencesObserver, null);
});

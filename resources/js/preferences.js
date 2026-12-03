/**
 * Wires up the fields `_prefs.twig` renders on Craft's preferences page.
 *
 * Published through the plugin's `$scripts`, so it loads once as a cached file on
 * every CP page, ahead of the module that starts Craft's app; the template only calls
 * it, with what only the server knows. `tests/js/prefs.test.mjs` runs it against a
 * stand-in page.
 *
 * @param {object} config
 * @param {string} config.url The action that saves a change.
 * @param {string} config.token The CSRF token for it.
 * @param {{light: string, dark: string}} config.defaults The site default appearance
 *   for each mode, which "Site default" applies. Empty is Craft's own.
 * @param {string} config.craftTheme Craft's saved Theme, for when its radios can't be
 *   read: light, dark or system.
 * @param {string} config.buttonDefault The site's default button colour, or empty for
 *   Craft's own.
 * @param {Object<string, string>} [config.buttonHandles] Picker values that aren't
 *   colour names (Craft Red's hex), to the names Cast stores.
 */
function CastPreferences(config) {
  // Craft's preferences page is UI nodes Vue renders after the document loads, which
  // can be after this runs. So rather than look once, this watches the page until
  // Cast's fragment is there, and keeps watching while the page is open, as Craft may
  // render it afresh; it stops once that's gone. One watcher for the page, swapped for
  // this call's, so repeated calls don't stack them.
  //
  // The fields stay where Craft's hook renders them, under Theme. Craft gives plugins
  // no way to place them anywhere else, and moving them within markup Vue owns broke
  // when Craft rebuilt the page.
  if (window.CastPreferencesObserver) {
    window.CastPreferencesObserver.disconnect();
    window.CastPreferencesObserver = null;
  }

  var dataset = document.documentElement.dataset;

  // Every theme's stylesheet is already on the page, so each change repaints at once.
  var keys = {light: 'castLight', dark: 'castDark'};

  // The colour Craft's own primary buttons are, as the picker names it.
  var craftButton = 'blue';

  var seen = false;

  function save(body, what) {
    window
      .fetch(config.url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-CSRF-TOKEN': config.token,
        },
        body: JSON.stringify(body),
      })
      .then(function (response) {
        if (!response.ok) {
          throw new Error(response.statusText);
        }
      })
      .catch(function () {
        console.error('Cast couldn’t save the ' + what + '.');
      });
  }

  function bind(root) {
    root.setAttribute('data-cast-ready', '');

    var fields = Array.prototype.slice.call(root.querySelectorAll('[data-cast-field]'));
    var contrast = root.querySelector('#cast-contrast');

    // Shows the appearances Theme's value can use: both for System, one for Light or
    // Dark. The button colour applies in either mode, so it always shows.
    function layout(theme) {
      fields.forEach(function (field) {
        var scheme = field.getAttribute('data-cast-field');
        var visible = !(scheme in keys) || theme === 'system' || theme === scheme;

        field.style.display = visible ? '' : 'none';
      });
    }

    // Craft's Theme radios are native inputs named `theme`. If Craft's markup changes,
    // the appearances keep what the server rendered for the saved Theme.
    var checked = document.querySelector('input[name="theme"][type="radio"]:checked');
    layout(checked ? checked.value : config.craftTheme);

    // Follow Craft's Theme field as it changes, before it's saved. Delegated from the
    // document, as Vue owns those radios and may replace them. One listener for the
    // page, swapped for this render's, so re-renders don't stack them.
    if (window.CastThemeListener) {
      document.removeEventListener('change', window.CastThemeListener);
    }

    window.CastThemeListener = function (event) {
      var input = event.target;

      if (input && input.name === 'theme' && input.type === 'radio' && input.checked) {
        layout(input.value);
      }
    };

    document.addEventListener('change', window.CastThemeListener);

    fields.forEach(function (field) {
      var select = field.querySelector('select[data-cast-scheme]');

      if (!select) {
        return;
      }

      select.addEventListener('change', function () {
        var scheme = select.getAttribute('data-cast-scheme');
        var handle = select.value === 'inherit' ? config.defaults[scheme] : select.value;

        if (handle) {
          dataset[keys[scheme]] = handle;
        } else {
          delete dataset[keys[scheme]];
        }

        var body = {};
        body[scheme] = select.value;
        save(body, scheme + ' appearance');
      });
    });

    // The picker shows each colour once. Craft's own blue stores as Craft's own, and the
    // site default's colour stores as following the site default, so a user can hand
    // control back without a row for it.
    var button = fields.filter(function (field) {
      return field.getAttribute('data-cast-field') === 'button';
    })[0];

    if (button) {
      button.addEventListener('change', function () {
        var color = (config.buttonHandles || {})[button.value] || button.value;

        if (!color) {
          return;
        }

        var applied = color === craftButton ? '' : color;
        var stored = color === (config.buttonDefault || craftButton) ? 'inherit' : applied;

        if (applied) {
          dataset.castButton = applied;
        } else {
          delete dataset.castButton;
        }

        save({buttonColor: stored}, 'button colour');
      });
    }

    if (contrast) {
      contrast.addEventListener('change', function () {
        if (contrast.checked) {
          dataset.castContrast = 'more';
        } else {
          delete dataset.castContrast;
        }

        save({highContrast: contrast.checked}, 'contrast setting');
      });
    }
  }

  function update() {
    // Bind to the newest copy of the fragment, once.
    var roots = document.querySelectorAll('#cast-prefs');
    var root = roots[roots.length - 1];

    if (root && !root.hasAttribute('data-cast-ready')) {
      seen = true;
      bind(root);
    }

    // Gone from the page: nothing more to watch for.
    if (seen && !roots.length && observer) {
      observer.disconnect();
      window.CastPreferencesObserver = null;
    }
  }

  var observer = window.MutationObserver ? new window.MutationObserver(update) : null;

  if (observer) {
    observer.observe(document.documentElement, {childList: true, subtree: true});
    window.CastPreferencesObserver = observer;
  }

  update();
}

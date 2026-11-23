// Options page for GitHub PR Test Toggle. Uses GHTT from matcher.js.
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const patternsEl = $('#patterns');
  const errorsEl = $('#errors');
  const tryEl = $('#try');
  const tryResultEl = $('#try-result');
  const hideHiddenEl = $('#hideHiddenDefault');
  const statusEl = $('#status');

  let statusTimer = null;
  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = kind || '';
    clearTimeout(statusTimer);
    if (text) statusTimer = setTimeout(() => setStatus(''), 2500);
  }

  function fillForm(settings) {
    patternsEl.value = settings.patterns.join('\n');
    const radio = document.querySelector(
      `input[name="defaultMode"][value="${settings.defaultMode}"]`
    );
    if (radio) radio.checked = true;
    hideHiddenEl.checked = settings.hideHiddenDefault;
    validate();
  }

  function readForm() {
    const mode = document.querySelector('input[name="defaultMode"]:checked');
    return GHTT.normalizeSettings({
      patterns: patternsEl.value.split(/\r?\n/),
      defaultMode: mode ? mode.value : undefined,
      hideHiddenDefault: hideHiddenEl.checked,
    });
  }

  // Compile the current patterns, list any bad lines, and run "Try a path".
  function validate() {
    const { matchers, errors } = GHTT.compilePatterns(
      patternsEl.value.split(/\r?\n/)
    );
    errorsEl.replaceChildren(
      ...errors.map((e) => {
        const li = document.createElement('li');
        li.textContent = `Line ${e.line}: ${e.source} - ${e.message}`;
        return li;
      })
    );

    const path = tryEl.value.trim();
    if (!path) {
      tryResultEl.textContent = '';
      tryResultEl.className = '';
    } else {
      const hit = GHTT.findMatch(matchers, path);
      tryResultEl.textContent = hit
        ? `Test file (matched ${hit.source})`
        : 'Not a test file';
      tryResultEl.className = hit ? 'hit' : 'miss';
    }
    return errors.length === 0;
  }

  async function load() {
    let stored = null;
    try {
      const items = await chrome.storage.sync.get('settings');
      stored = items && items.settings;
    } catch (e) {
      setStatus('Could not read saved settings: ' + e.message, 'error');
    }
    fillForm(GHTT.normalizeSettings(stored));
  }

  async function save() {
    if (!validate()) {
      setStatus('Fix the invalid pattern lines before saving.', 'error');
      return;
    }
    const settings = readForm();
    // Keep the text as typed (trimmed), dropping blank lines.
    settings.patterns = settings.patterns.map((p) => p.trim()).filter(Boolean);
    try {
      await chrome.storage.sync.set({ settings });
      fillForm(settings);
      setStatus('Saved', 'ok');
    } catch (e) {
      setStatus('Save failed: ' + e.message, 'error');
    }
  }

  function restoreDefaults() {
    fillForm(GHTT.normalizeSettings(null));
    setStatus('Defaults restored. Click Save to keep them.');
  }

  patternsEl.addEventListener('input', validate);
  tryEl.addEventListener('input', validate);
  $('#save').addEventListener('click', save);
  $('#restore').addEventListener('click', restoreDefaults);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      save();
    }
  });

  load();
})();

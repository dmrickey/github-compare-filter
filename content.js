// GitHub PR Test Toggle - content script
// Runs on github.com; activates only on /<owner>/<repo>/pull/<n>/changes.
(() => {
  'use strict';

  const MODES = [
    ['hide', 'Hide tests'],
    ['default', 'Default'],
    ['only', 'Only tests'],
  ];

  // ---- Settings (see options.html; shared helpers in matcher.js) ----
  // Which files count as tests, which toggle is selected on load, and
  // whether "Hide hidden" starts checked. Loaded from chrome.storage.sync;
  // GHTT.DEFAULT_SETTINGS applies until then and when nothing is stored.
  let settings = GHTT.normalizeSettings(null);
  let matchers = GHTT.compilePatterns(settings.patterns).matchers;
  let settingsLoaded = false;

  function useSettings(raw) {
    settings = GHTT.normalizeSettings(raw);
    matchers = GHTT.compilePatterns(settings.patterns).matchers;
  }

  // State resets to the configured defaults on every page load and
  // whenever the user moves to a different pull request.
  const state = { mode: settings.defaultMode, hideHidden: settings.hideHiddenDefault, pr: null };

  function resetState() {
    state.mode = settings.defaultMode;
    state.hideHidden = settings.hideHiddenDefault;
  }

  // Every file path seen so far on this PR (from tree leaves and diff
  // headers). GitHub unmounts a folder's children when it is collapsed, so
  // this is what lets a collapsed folder keep its dimmed/removed state.
  const knownFiles = new Set();

  // Folders this script collapsed because all their children were hidden.
  // A folder is only auto-collapsed once, so the user can still expand it.
  const autoCollapsed = new Set();

  // Folders we are still trying to collapse. On a fresh page load the
  // script can run before GitHub's React has attached its click handlers,
  // so a single click may be ignored. We keep clicking (with a gap between
  // attempts) until the folder is observed collapsed, or we time out.
  const pendingCollapse = new Map(); // path -> { first, last }
  const COLLAPSE_RETRY_MS = 300;
  const COLLAPSE_TIMEOUT_MS = 20000;

  const INVISIBLE_MARKS = new RegExp('[' + String.fromCharCode(0x200e, 0x200f) + ']', 'g'); // LRM, RLM
  const clean = (s) => (s || '').replace(INVISIBLE_MARKS, '').trim();
  const isTestPath = (p) => GHTT.findMatch(matchers, clean(p)) !== null;
  const isHiddenPath = (p) => {
    if (state.mode === 'hide') return isTestPath(p);
    if (state.mode === 'only') return !isTestPath(p);
    return false;
  };

  const PR_RE = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/changes(?:\/|$)/;
  const currentPr = () => {
    const m = PR_RE.exec(location.pathname);
    return m ? m[1] + '/' + m[2] + '#' + m[3] : null;
  };

  // ---- Diff list ----
  // "diff-<hash>" element id -> file path, learned from the file tree's
  // links. Used when a diff header gives us nothing else to go on.
  const diffPathsById = new Map();

  function learnTreeLinks() {
    document
      .querySelectorAll('[role="treeitem"] a[href^="#diff-"]')
      .forEach((a) => {
        const li = a.closest('[role="treeitem"]');
        if (li && li.id) {
          diffPathsById.set(a.getAttribute('href').slice(1), clean(li.id));
        }
      });
  }

  // Work out which file a diff entry shows. GitHub only adds the
  // data-file-path button for modified files; added files have none, so
  // fall back to the header's file-name heading, then to the tree link.
  function diffEntryPath(entry) {
    const attr = entry.querySelector('[data-file-path]');
    if (attr) {
      const p = clean(attr.getAttribute('data-file-path'));
      if (p) return p;
    }
    const h3 = entry.querySelector('[class*="diff-file-header"] h3');
    if (h3) {
      const p = clean(h3.textContent);
      if (p) return p;
    }
    const target = entry.matches('[id^="diff-"]')
      ? entry
      : entry.querySelector('[id^="diff-"]');
    return (target && diffPathsById.get(target.id)) || '';
  }

  function applyDiffs() {
    learnTreeLinks();
    let entries = document.querySelectorAll('[class*="diffEntry"]');
    if (!entries.length) {
      entries = document.querySelectorAll('[id^="diff-"][class*="diff__"]');
    }
    entries.forEach((entry) => {
      const path = diffEntryPath(entry);
      if (!path) return; // not rendered yet
      knownFiles.add(path);
      entry.classList.toggle('ghtt-diff-hidden', isHiddenPath(path));
    });
  }

  // ---- File tree ----
  // Tree items are <li role="treeitem" id="<full path>">. Folders contain a
  // <ul role="group"> with their children (only while expanded).
  function applyTree() {
    const tree =
      document.querySelector('#pr-file-tree [role="tree"]') ||
      document.querySelector('[role="tree"]');
    if (!tree) return;

    const childItems = (parent) =>
      [...parent.children].filter((c) => c.getAttribute('role') === 'treeitem');

    const walk = (li) => {
      const group = li.querySelector(':scope > [role="group"]');
      const isFolder = !!group || li.getAttribute('aria-expanded') !== null;
      li.classList.toggle('ghtt-tree-file', !isFolder);

      let dimmed = false;
      let removed = false;

      if (!isFolder) {
        const path = clean(li.id || li.getAttribute('aria-label'));
        if (li.id) knownFiles.add(path);
        dimmed = isHiddenPath(path);
        removed = dimmed && state.hideHidden;
      } else {
        const kids = group ? childItems(group) : [];
        if (kids.length) {
          let anyVisible = false;
          let allDimmed = true;
          for (const kid of kids) {
            const r = walk(kid);
            if (r.visible) anyVisible = true;
            if (!r.dimmed) allDimmed = false;
          }
          dimmed = allDimmed;
          removed = state.hideHidden && !anyVisible;
        } else {
          // Collapsed folder: children are not in the DOM. Judge it by the
          // files we have already seen under its path; fall back to the
          // folder's own path if we have never seen any.
          const prefix = clean(li.id) + '/';
          let seen = 0;
          let hidden = 0;
          for (const f of knownFiles) {
            if (!f.startsWith(prefix)) continue;
            seen++;
            if (isHiddenPath(f)) hidden++;
          }
          if (seen) {
            dimmed = hidden === seen;
          } else {
            dimmed = isHiddenPath(prefix) && state.mode !== 'only';
          }
          removed = dimmed && state.hideHidden;
        }
      }

      li.classList.toggle('ghtt-tree-dimmed', dimmed);
      li.classList.toggle('ghtt-tree-removed', removed);
      if (isFolder) syncCollapse(li, dimmed);
      return { visible: !removed, dimmed };
    };

    childItems(tree).forEach(walk);
  }

  // Collapse a folder the first time it becomes fully hidden; expand it
  // again if a mode change makes it visible and we were the ones who
  // collapsed it. Manual expand/collapse by the user is left alone.
  function syncCollapse(li, dimmed) {
    const path = clean(li.id);
    const isExpanded = () => li.getAttribute('aria-expanded') === 'true';
    const row = li.querySelector(':scope > [class*="item-container"]');
    if (!row) return;

    if (!dimmed) {
      pendingCollapse.delete(path);
      if (autoCollapsed.has(path)) {
        autoCollapsed.delete(path);
        if (!isExpanded()) row.click();
      }
      return;
    }

    if (autoCollapsed.has(path)) return;

    if (!isExpanded()) {
      // Collapsed, whether by us or already: treat it as ours so a later
      // mode change can re-expand it.
      autoCollapsed.add(path);
      pendingCollapse.delete(path);
      return;
    }

    const now = Date.now();
    const pending = pendingCollapse.get(path);
    if (pending) {
      if (now - pending.first > COLLAPSE_TIMEOUT_MS) return; // give up
      if (now - pending.last < COLLAPSE_RETRY_MS) return; // too soon
      pending.last = now;
    } else {
      pendingCollapse.set(path, { first: now, last: now });
    }
    row.click();
    if (!isExpanded()) {
      autoCollapsed.add(path);
      pendingCollapse.delete(path);
    }
  }

  // ---- Controls ----
  function renderSegment() {
    const seg = document.getElementById('ghtt-seg');
    if (!seg) return;
    seg.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode));
    });
  }

  function ensureControls() {
    // Three-way toggle, placed just before GitHub's "n / m viewed" controls.
    const fileControls = document.querySelector(
      'section[class*="toolbar"] [class*="file-controls"]'
    );
    if (fileControls && !document.getElementById('ghtt-seg')) {
      const seg = document.createElement('div');
      seg.id = 'ghtt-seg';
      seg.className = 'ghtt-seg';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', 'Test file visibility');
      for (const [value, label] of MODES) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.mode = value;
        b.textContent = label;
        b.addEventListener('click', () => {
          state.mode = value;
          renderSegment();
          apply();
        });
        seg.appendChild(b);
      }
      fileControls.parentElement.insertBefore(seg, fileControls);
    }
    renderSegment();

    // "Hide hidden" checkbox at the top of the file tree.
    const filter = document.getElementById('diff-file-tree-filter');
    if (filter && !document.getElementById('ghtt-hide-hidden')) {
      const label = document.createElement('label');
      label.id = 'ghtt-hide-hidden';
      label.className = 'ghtt-hide-hidden';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.addEventListener('change', () => {
        state.hideHidden = cb.checked;
        apply();
      });
      const count = document.createElement('span');
      count.className = 'ghtt-count';
      label.append(cb, document.createTextNode('Hide hidden'), count);
      filter.parentElement.insertBefore(label, filter);
    }
    const cb = document.querySelector('#ghtt-hide-hidden input');
    if (cb) cb.checked = state.hideHidden;
  }

  // "(n files)" next to the checkbox: how many files the current mode
  // hides, counted over every file path seen so far so that files inside
  // collapsed folders are included.
  function renderCount() {
    const el = document.querySelector('#ghtt-hide-hidden .ghtt-count');
    if (!el) return;
    let n = 0;
    for (const f of knownFiles) if (isHiddenPath(f)) n++;
    el.textContent = '(' + n + (n === 1 ? ' file)' : ' files)');
  }

  function removeControls() {
    const seg = document.getElementById('ghtt-seg');
    if (seg) seg.remove();
    const hh = document.getElementById('ghtt-hide-hidden');
    if (hh) hh.remove();
  }

  function clearClasses() {
    const classes = [
      'ghtt-diff-hidden',
      'ghtt-tree-dimmed',
      'ghtt-tree-removed',
      'ghtt-tree-file',
    ];
    document
      .querySelectorAll(classes.map((c) => '.' + c).join(', '))
      .forEach((el) => el.classList.remove(...classes));
  }

  // ---- Orchestration ----
  function apply() {
    if (!settingsLoaded) return;
    const pr = currentPr();
    if (!pr) {
      if (state.pr !== null) {
        state.pr = null;
        removeControls();
        clearClasses();
      }
      return;
    }
    if (pr !== state.pr) {
      // New page / different PR: back to defaults.
      state.pr = pr;
      resetState();
      knownFiles.clear();
      diffPathsById.clear();
      autoCollapsed.clear();
      pendingCollapse.clear();
      removeControls();
    }
    ensureControls();
    applyDiffs();
    applyTree();
    renderCount();
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      apply();
    });
  }

  // GitHub renders diffs lazily and navigates client-side, so re-apply on
  // any DOM change (coalesced to one pass per frame). Class changes are
  // frequent on the page, so only react to one that strips a class of ours,
  // which happens if React rewrites an element's className.
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'childList') return schedule();
      const before = r.oldValue || '';
      const after = String(r.target.className || '');
      if (before.includes('ghtt-') && !after.includes('ghtt-')) return schedule();
    }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class'],
    attributeOldValue: true,
  });
  window.addEventListener('popstate', schedule);
  document.addEventListener('turbo:load', schedule);
  document.addEventListener('turbo:render', schedule);

  // ---- Load settings, then start ----
  const storage =
    typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync;

  function start() {
    settingsLoaded = true;
    resetState();
    apply();
  }

  if (storage) {
    storage
      .get('settings')
      .then((items) => useSettings(items && items.settings))
      .catch(() => {})
      .then(start);

    // Settings saved from the options page take effect immediately: new
    // patterns are applied and the toggles go back to the new defaults.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' || !changes.settings) return;
      useSettings(changes.settings.newValue);
      resetState();
      schedule();
    });
  } else {
    start(); // not running as an extension (e.g. injected for testing)
  }
})();

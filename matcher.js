// Shared by content.js and options.js. Classic script (no modules), so it
// exposes a single global: GHTT.
var GHTT = (() => {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    // One pattern per entry. Globs are matched case-insensitively.
    // A line written as /.../flags is treated as a raw regular expression.
    patterns: Object.freeze([
      '*.{spec,test,mock}.{ts,tsx,js,jsx}',
      '**/__tests__/**',
      '**/e2e/**',
      '*.Tests.Unit/**.*',
      '*Tests.cs',
    ]),
    defaultMode: 'hide', // 'hide' | 'default' | 'only'
    hideHiddenDefault: true,
  });

  const MODES = ['hide', 'default', 'only'];

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Translate the body of a glob (no anchors) into regex source.
  //   **/   -> any number of leading directories (including none)
  //   **    -> anything, including slashes
  //   *     -> anything except a slash
  //   ?     -> one character except a slash
  //   {a,b} -> alternatives (each alternative is itself a glob)
  function globBody(glob) {
    let out = '';
    let i = 0;
    while (i < glob.length) {
      const c = glob[i];
      if (c === '*') {
        if (glob[i + 1] === '*') {
          i += 2;
          if (glob[i] === '/') {
            out += '(?:.*/)?';
            i += 1;
          } else {
            out += '.*';
          }
        } else {
          out += '[^/]*';
          i += 1;
        }
      } else if (c === '?') {
        out += '[^/]';
        i += 1;
      } else if (c === '{') {
        const end = glob.indexOf('}', i);
        if (end === -1) {
          out += '\\{';
          i += 1;
        } else {
          const alts = glob.slice(i + 1, end).split(',');
          out += '(?:' + alts.map(globBody).join('|') + ')';
          i = end + 1;
        }
      } else {
        out += escapeRe(c);
        i += 1;
      }
    }
    return out;
  }

  // A glob with no slash matches the file name anywhere in the tree
  // (like .gitignore). A glob with a slash matches the whole path.
  function globToRegExp(glob) {
    glob = glob.replace(/^\.?\//, ''); // tolerate a leading "/" or "./"
    const body = globBody(glob);
    return glob.includes('/')
      ? new RegExp('^' + body + '$', 'i')
      : new RegExp('(?:^|/)' + body + '$', 'i');
  }

  const REGEX_LINE = /^\/(.+)\/([a-z]*)$/;

  // lines: string[] -> { matchers: {source, regex}[], errors: {line, source, message}[] }
  // Blank lines and lines starting with # are ignored.
  function compilePatterns(lines) {
    const matchers = [];
    const errors = [];
    (lines || []).forEach((raw, index) => {
      const source = String(raw).trim();
      if (!source || source.startsWith('#')) return;
      try {
        const m = REGEX_LINE.exec(source);
        const regex = m
          ? new RegExp(m[1], m[2].replace(/[gy]/g, '')) // no sticky/global state
          : globToRegExp(source);
        matchers.push({ source, regex });
      } catch (e) {
        errors.push({ line: index + 1, source, message: e.message });
      }
    });
    return { matchers, errors };
  }

  // Returns the first matcher that matches, or null.
  function findMatch(matchers, path) {
    for (const m of matchers) if (m.regex.test(path)) return m;
    return null;
  }

  // Merge stored settings with defaults and sanitise bad values.
  function normalizeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const patterns = Array.isArray(s.patterns)
      ? s.patterns.map(String)
      : [...DEFAULT_SETTINGS.patterns];
    const defaultMode = MODES.includes(s.defaultMode)
      ? s.defaultMode
      : DEFAULT_SETTINGS.defaultMode;
    const hideHiddenDefault =
      typeof s.hideHiddenDefault === 'boolean'
        ? s.hideHiddenDefault
        : DEFAULT_SETTINGS.hideHiddenDefault;
    return { patterns, defaultMode, hideHiddenDefault };
  }

  return {
    DEFAULT_SETTINGS,
    MODES,
    globToRegExp,
    compilePatterns,
    findMatch,
    normalizeSettings,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GHTT;

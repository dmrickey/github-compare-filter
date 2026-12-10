# GitHub PR Test Toggle

A small Chrome extension for GitHub's pull request **Files changed** view
(`/pull/<n>/changes`). It adds a three-way toggle that hides test files, shows
everything, or shows only test files, and dims the matching entries in the
file tree.

No build step. Plain Manifest V3, a content script, a stylesheet, and an
options page.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder.
4. Open any PR's **Files changed** tab. Reload the page if it was already open.

After editing any of the source files, click the reload icon on the
extension's card in `chrome://extensions`, then reload the GitHub tab.

## What it does

**Toolbar toggle** (top right, next to "n / m viewed"):

| Option | Diff list | File tree |
| --- | --- | --- |
| Hide tests (default) | Test file diffs removed | Test files dimmed |
| Default | Everything shown | Nothing dimmed |
| Only tests | Non-test diffs removed | Non-test files dimmed |

**Dimmed** tree items get opacity 0.2, italic text, and are not clickable.
A folder is dimmed when every child inside it is dimmed. Dimmed folders stay
clickable so they can still be collapsed and expanded.

A folder whose children are all dimmed is **collapsed automatically** the
first time that becomes true (on load, or after a mode change). You can
expand it by hand afterwards and it stays open. If a later mode change makes
the folder visible again, the extension re-expands it, but only folders it
collapsed itself; folders you collapsed are left alone.

**Hide hidden** checkbox (top of the file tree, on by default): removes
dimmed files from the tree entirely. Folders left with no visible children are
removed too. Uncheck it to see the dimmed entries instead. The count next to
it, such as "(13 files)", is how many files the current mode hides.

The toggle and checkbox go back to their configured defaults on every page
load and when you move to a different PR. The per-page choice itself is not
persisted; the defaults are (see Settings).

## Settings

Open them from `chrome://extensions` > the extension's **Details** >
**Extension options**, or right-click the extension icon > **Options**.
Saving applies to any PR page that is already open.

- **Test file patterns**: one per line, matched against the file's full
  path in the PR. See below.
- **Toggle selected on page load**: Hide tests (default), Default, or Only
  tests.
- **Start with "Hide hidden" checked**: on by default.

**Restore defaults** fills the form with the built-in values; click **Save**
to keep them. Settings are stored in `chrome.storage.sync`, so they follow
your Chrome profile.

### Pattern syntax

Globs, case-insensitive:

| Pattern | Matches |
| --- | --- |
| `*.spec.ts` | any file named `*.spec.ts` in any folder (no `/` in the pattern, so it matches the file name, like `.gitignore`) |
| `**/tests/**` | anything under a folder named `tests` at any depth |
| `src/**/*.spec.ts` | `.spec.ts` files anywhere under `src/` |
| `*.{spec,test}.{ts,tsx}` | braces list alternatives |
| `a?.ts` | `?` is one character, not `/` |

`*` never crosses a `/`; `**` does. A pattern containing a `/` is matched
against the whole path.

Wrap a line in slashes to use a regular expression exactly as written,
with its own flags: `/\.spec\.tsx?$/i`. Lines starting with `#` are ignored.
The options page shows invalid regex lines and has a "Try a path" box so you
can check a path against the current list before saving.

The built-in defaults reproduce the original hardcoded rules:

```
*.{spec,test,mock}.{ts,tsx,js,jsx}
**/__tests__/**
**/e2e/**
```

## Known limits

- Only the new `/pull/<n>/changes` view is supported. The classic
  `/pull/<n>/files` view, commit pages, and compare pages are not touched.
- GitHub's own counters ("Files changed 33", "0 / 33 viewed") come from the
  server and still count hidden files.
- GitHub's file tree only renders a folder's children while it is expanded.
  The extension remembers every file path it has seen (tree leaves and diff
  headers) and judges a collapsed folder by the known files under it. A
  collapsed folder whose contents were never rendered falls back to its own
  path (so a collapsed `__tests__` folder is still dimmed).
- Hidden files are blocked from mouse clicks but can still be reached with
  the keyboard.
- The script relies on GitHub's current markup: diff entries whose class
  contains `diffEntry`, with the file path taken from a `data-file-path`
  attribute (modified files), the header's `<h3>` (all files), or the tree
  link to the diff's id; `<li role="treeitem" id="<path>">` in the tree; and
  a toolbar element whose class contains `file-controls`. If GitHub changes
  those, the selectors in `content.js` will need updating.

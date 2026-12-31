# Changelog

All notable changes to this project are documented in this file.

Changes are organized into the following categories:

- **Added:** New features or functionality introduced to the project.
- **Changed:** Modifications to existing functionality that do not add new features.
- **Fixed:** Bug fixes that resolve issues or correct unintended behavior.
- **Removed:** Features or components that have been removed from the project.

## [Unreleased]

- Changes for the next release are available in development branches.

## [v1.0.1] - 2026-12-31

Version 1.0.1. Tracked in [issue #2](https://github.com/dileepadev/gnome-clipboard-manager/issues/2).

### Changed - v1.0.1

- Added a regression test for re-copying the newest entry.

### Fixed - v1.0.1

- Copying the newest history entry again did not save its new time, so automatic removal could delete it too early after a screen lock or restart.

## [v1.0.0] - 2026-11-15

Initial release, version 1.0.0 (`version-name` in metadata; the integer `version` is assigned by extensions.gnome.org). Tracked in [issue #1](https://github.com/dileepadev/gnome-clipboard-manager/issues/1).

### Added - v1.0.0

- **Clipboard history** from the top bar: event-driven, cancellable, bounded capture of text (exact UTF-8, whitespace, and multiline) with stale-result guards; most-recent-first history with exact deduplication, search, pins, copy-back, per-entry delete, confirmed clear-history, and pause/resume.
- **Images**: PNG kept byte-for-byte; JPEG, WebP, GIF, and BMP from image-only sources converted to PNG in GdkPixbuf worker threads after header dimension checks (decompression-bomb guard). Thumbnails, binary copy-back, pins, and persistence for images; labelled "Image" and found by searching image, picture, photo, or screenshot.
- **Capture time** on every entry ("Just now", "Today at 18:27", "Yesterday at 09:12", "Nov 10 at 14:03"), following the 12/24-hour clock setting; copying an entry again updates it.
- **Snippets**: named texts managed in Preferences (add, edit, reorder, delete, delete all), shown at the top of the menu, filtered by search, and copied with one click or Enter; copying a snippet does not add it to history.
- **Automatic removal** of unpinned entries after a set number of hours, and optional clearing of unpinned entries when the screen locks.
- **Optional encrypted local history** (off by default; see Security).
- **Preferences** (GTK 4/libadwaita): history limits, privacy (pause, saved history, expiry, clear on lock), keyboard shortcut (Super+Shift+V by default, can be disabled), Snippets, and an **About** page (version 1.0.0, links, privacy summary).
- Community standards: contribution, commit, branch, and pull request guidelines; code of conduct; security policy; MIT license; issue and pull request templates; versioning guidance.

### Changed - v1.0.0

- Panel spacing matches AppIndicator icons in Ubuntu's compact mode: the icon is a `system-status-icon` inside a `panel-status-indicators-box`, with 10px button padding.
- History rows keep their natural height when the list scrolls, so capture times and thumbnails are never clipped; a slim 4px scrollbar keeps clear of the pin and delete buttons.
- Keyboard: Enter copies the first visible item and Down moves into the list (snippets first); rows are rebuilt only when needed, so focus survives new clipboard events.
- Version 2 history records add images and copy times while still reading version 1 text history.
- Memory-only by default; history is discarded when the extension disables, including at screen lock.
- Saved history and snippets are encrypted with ChaCha20 and authenticated with HMAC-SHA256 (encrypt-then-MAC, fresh random nonce per save), each with its own random key in the login keyring. Files are private (0600) in a 0700 directory with atomic replacement; nothing is written unencrypted; tampered files are rejected; turning saved history off or clearing it deletes the file and its key. Earlier plaintext `history.json` files are migrated on the next save.
- Sources that advertise `x-kde-passwordManagerHint` are skipped; clipboard contents are never logged or sent over the network.
- Bounded transfers, entry sizes, history totals, image bytes, and pixel counts; serialized persistence with load/write race protection for clear, delete, and teardown.
- Snippet names and About page text render as plain text (no Pango markup); the clock-format setting is owned by the menu and released on disable.
- GitHub Actions are pinned to commit SHAs with `persist-credentials: false`.
- Licensing: MIT, with `SPDX-License-Identifier: MIT` in all source, test, and script files.
- Tests (`make check`, also in CI): 53 pure behavior tests (history, limits, capture races, persistence, images and header guards, snippets, copy times and expiry, capture-time labels, RFC 8439 ChaCha20 vectors), real GJS/Gio storage and encryption checks, transfer and image-conversion checks, strict schemas, metadata, translation file coverage, and a reproducible ZIP.
- `scripts/runtime-test.py`: packaged extension in a private headless GNOME 51 / Wayland session with a private unlocked keyring and normal version validation — native GTK copy/copy-back, PNG capture and byte-identical paste-back, menu actions, pause, encrypted persistence, ten enable/disable cycles, and three preferences open/close cycles. It clears sandbox overrides (for example from snap-installed editors).
- Additional headless checks: snippets (load, filter, copy without history), expiry, clear-on-lock with a simulated lock, capture-time layout, and dark-mode screenshots (Dash-to-Panel top bar, synthetic data).
- Worst-case search over a full 4 MiB text history measured about 3 ms per keystroke.
- Confirmed working in daily use on a GNOME 51 desktop. GNOME 46 and 50 are listed in metadata but were not separately tested. No version has been released yet.

<!-- e.g., -->
<!-- Unreleased -->
<!-- v2.0.0 -->
<!-- v1.0.1 -->
<!-- v1.0.0 -->
<!-- v0.0.1 -->

[Unreleased]: https://github.com/dileepadev/gnome-clipboard-manager/branches
[v1.0.0]: https://github.com/dileepadev/gnome-clipboard-manager/releases/tag/v1.0.0
[v1.0.1]: https://github.com/dileepadev/gnome-clipboard-manager/releases/tag/v1.0.1

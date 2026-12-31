# Clipboard Manager

A GNOME Shell extension for searching, pinning, and reusing clipboard text and images from the top bar.

**Version 1.0.1.** Tested on GNOME 51 (Wayland), in daily use on a desktop and in isolated headless sessions. GNOME 46 and 50 stay listed in metadata but were not separately re-tested for this release. Release steps are tracked in [issue #1](https://github.com/dileepadev/gnome-clipboard-manager/issues/1).

## Features

- Event-driven text and image capture (PNG, JPEG, WebP, GIF, and BMP), exact deduplication, and most-recent-first history.
- Screenshot thumbnails and binary image copy-back, including pinning and optional persistence.
- Search, a pinned section, copy-back, individual deletion, and confirmed clear-history.
- Each entry shows when it was captured ("Just now", "Today at 18:27", "Yesterday at 09:12", "Nov 10 at 14:03"), following your 12/24-hour clock setting. Copying an entry again updates its time.
- Pause/resume capture, with a distinct paused panel icon.
- A configurable **Super + Shift + V** shortcut and GTK/libadwaita preferences.
- Memory-only history by default, with opt-in encrypted local persistence.
- **Snippets**: named texts (addresses, signatures, templates) shown at the top of the menu and copied in one click.
- Optional automatic removal of unpinned entries after a number of hours, and optional clearing of unpinned entries when the screen locks.
- An **About** page in preferences.
- Bounded text/image transfers and history; no polling, network access, or clipboard-content logging.

Selecting an entry copies its text or image to the normal clipboard. Paste it into the destination application using its usual paste command. Screenshots and images copied from browsers, image viewers, and editors appear with thumbnails. PNG images are kept byte-for-byte; JPEG, WebP, GIF, and BMP images are converted to PNG when captured so they paste into any application (animated GIFs keep their first frame). JPEG, WebP, GIF, and BMP are captured only when the source offers no text, so copying spreadsheet cells keeps the text rather than a bitmap of it. Copied files (for example, an image file copied in Files), other image formats, rich formatting, PRIMARY selection, and automatic paste are outside v1.0.0 scope; applications offering a plain-text representation can still have that text captured.

![Clipboard Manager menu with snippets and history entries showing their capture times](assets/menu.png)

![Snippets preferences: add, edit, reorder, and delete snippets](assets/preferences-snippets.png)

Screenshots: dark style, Dash-to-Panel top bar, synthetic data, from an isolated GNOME 51 test session.

## Install the development preview

Build requirements: `glib-compile-schemas` (for `make schemas`). From a clone of
the repository, compile the settings schema and link the checkout into your local
extensions directory:

```bash
git clone https://github.com/dileepadev/gnome-clipboard-manager.git
cd gnome-clipboard-manager
make schemas
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/clipboard-manager@dileepa.dev
```

Log out and log back in so GNOME Shell discovers the new extension, then enable it:

```bash
gnome-extensions enable clipboard-manager@dileepa.dev
gnome-extensions prefs clipboard-manager@dileepa.dev
```

Because the extension directory is a symlink, `git pull` updates it in place. Run
`make schemas` again if the schema changed, then log out and back in: a fresh Shell
process is needed to load updated JavaScript modules.

To install a packaged ZIP instead, run `make pack` (requires Python 3) and
`gnome-extensions install --force dist/clipboard-manager@dileepa.dev.zip`. The ZIP
contains the compiled settings schema.

## History and privacy

The defaults are **50 entries** and **64 KiB per text entry**, with **4 MiB of text in total**. Preferences allow 1–500 entries and a text limit of 1 KiB–1 MiB per entry. Images have a separate **16 MiB per-image** limit (after conversion to PNG), a maximum of 32 megapixels, and a maximum dimension of 16,384 pixels. Combined text and image history is limited to **32 MiB**. Oversized content is skipped.

Text and PNG bytes are preserved exactly (other formats are stored as converted PNG), while text previews are shortened and image thumbnails are scaled. Search is case-insensitive and does not change history. Images can be found using `image`, `screenshot`, `png`, or their dimensions; image contents are not searched with OCR. The panel icon has the same inner spacing as AppIndicator icons (for example ChatGPT and Claude).

Pinned entries appear first and resist automatic eviction. If pins fill the available capacity, new entries are skipped. Explicitly reducing limits can remove entries, including the oldest pins. Clear-history includes pins and saved history, and leaves the current system clipboard unchanged.

Capture starts with the **next clipboard change** after enable, resume, or unlock; the existing clipboard is not imported. Pause stops capture immediately while keeping history available for copy-back. Memory-only history is discarded when the extension disables, including when the screen locks. Paused state and preferences are retained.

When you opt into persistence, history is saved **encrypted** in `gnome-clipboard-manager/history.sealed` under `$XDG_DATA_HOME` (normally `~/.local/share`). The file is encrypted with ChaCha20 and authenticated with HMAC-SHA256 (encrypt-then-MAC, with a fresh random nonce for every save). The random 512-bit key is stored in your default GNOME keyring (normally the login keyring, which is unlocked when you log in and protected by your login password), under "Clipboard Manager history encryption key".

- If the keyring is locked or unavailable, saved history is not loaded and nothing is written; history stays memory-only until the keyring is available. History is never written unencrypted.
- A tampered or corrupted file is rejected rather than decrypted. Deleting the key (for example in Passwords and Keys) makes the saved file unreadable; the next save starts a new encrypted history.
- Turning persistence off, or clearing history, deletes the file and the key, so stray copies of old files (for example in backups) cannot be decrypted later.
- A `history.json` file saved by an earlier development version is read once and replaced by the encrypted file on the next save.
- Encryption protects the file at rest (for example a copied home directory or backup). It does not protect history from programs running in your unlocked session, which can also read the unlocked keyring.

The directory and file are restricted to the current user (0700/0600). Saved text, images (as PNG), and pins are restored on enable/unlock. Images are stored as base64 inside the same encrypted history file. Existing version 1 text history is read automatically; new writes use version 2. Writes are asynchronous and serialized; turning persistence off or clearing history orders file removal after older saves. Teardown detaches UI/capture immediately and lets the latest bounded storage transaction finish; a subsequent enable waits for that transaction. An abrupt process termination or I/O failure can still lose recent changes.

Sources advertising `x-kde-passwordManagerHint` are skipped conservatively. Many applications do not provide such hints: **secret detection is incomplete**, and screenshots may contain private information. Pause capture before copying sensitive content. This extension does not clear copies held by other apps/managers, erase external backups, or provide forensic secure deletion. Never include private clipboard contents in reports or screenshots.

## Snippets

Manage snippets in **Preferences → Snippets**: add, edit, reorder, and delete
them, or delete them all. They appear at the top of the menu, are filtered by
the search box, and are copied with one click (or with Enter in the search box
when one matches). Copying a snippet does not add it to history.

Snippets are saved in `gnome-clipboard-manager/snippets.sealed` under
`$XDG_DATA_HOME`, encrypted the same way as saved history but with **their own
key** ("Clipboard Manager snippets encryption key"), so clearing or turning off
saved history never affects them. If the keyring is locked the page offers
**Try Again**; an unreadable file is never overwritten and can be deleted to start
over. Only the preferences window writes snippets; the Shell reads the file and
reloads it when it changes.

## Automatic removal

- **Remove entries after (hours)**: unpinned entries copied longer ago than this
  are removed (checked every minute). Copying an entry again restarts its age.
  0, the default, keeps entries until they are removed or the limit is reached.
- **Clear unpinned entries when the screen locks**: when saved history is on,
  unpinned entries are removed before the final save at lock, so only pins come
  back after unlocking. (Memory-only history is always discarded at lock.)

## Development

```bash
make check   # Node.js 22+, GJS, Python 3, GLib tools
make pack    # Reproducible ZIP in dist/
```

The optional headless runtime test requires GNOME Shell 51, PyGObject, and `dbus-broker-launch`:

```bash
/usr/bin/python3 scripts/runtime-test.py
```

It uses a private bus, temporary data/settings directories, a separate Wayland compositor, and synthetic clipboard text. It does not install into or use your current desktop session. See [development instructions](docs/DEVELOPMENT.md), [verification results and remaining checks](docs/TESTING.md), and [release tasks](TODO.md).

## Community

See [Contributing](CONTRIBUTING.md), [commit messages](COMMIT_MESSAGE_GUIDELINES.md), [branches](BRANCH_NAMING_GUIDELINES.md), [pull requests](PULL_REQUEST_GUIDELINES.md), [versioning](VERSIONING.md), and the [changelog](CHANGELOG.md). Reports are covered by the [code of conduct](CODE_OF_CONDUCT.md) and [security policy](SECURITY.md).

Licensed under the [MIT License](LICENSE).

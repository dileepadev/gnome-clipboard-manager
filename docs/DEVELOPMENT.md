# Development

Clipboard Manager is a GJS ES-module extension. Its UUID is `clipboard-manager@dileepa.dev`, settings schema is `org.gnome.shell.extensions.clipboard-manager`, and gettext domain matches the UUID. The current work is an uncommitted v1.0.0 development preview tracked in [issue #1](https://github.com/dileepadev/gnome-clipboard-manager/issues/1).

## Structure

| File | Responsibility |
| --- | --- |
| `extension.js` | Lifecycle, settings, keybinding, and module ownership |
| `clipboard.js` | Meta selection events, bounded transfers, cancellation, copy-back |
| `capture.js` | Async generation guards and pause/write suppression |
| `history.js` | Text/image history, byte limits, recency, search, pins, eviction, storage validation |
| `image.js`, `images.js` | Pure PNG and JPEG/WebP/GIF/BMP header bounds, base64 validation, async decoding, PNG conversion, and thumbnails |
| `indicator.js`, `stylesheet.css` | Accessible top-bar menu, stable rows, search, confirmation |
| `persistence.js` | Load invalidation and serialized/coalesced saves and deletion |
| `storage.js` | Async Gio filesystem access, private permissions, atomic replacement |
| `cipher.js` | Pure ChaCha20 (RFC 8439) and the sealed file layout |
| `sealed.js` | Encrypted persistence backend: keyring key storage (libsecret), `/dev/urandom` keys/nonces, HMAC-SHA256, sliced encryption, legacy plaintext migration |
| `prefs.js`, `schemas/` | GTK 4/libadwaita preferences and GSettings constraints |
| `scripts/`, `tests/` | Checks, deterministic packaging, isolated tests |

There are no runtime npm dependencies. Node.js 22+ is used only for pure behavior tests and syntax checking. `make check` also requires GJS, Python 3, `gsettings`, and `glib-compile-schemas`.

## Local development

```bash
make check
make pack
```

For a source checkout installation, compile schemas before linking into a test account's extension directory:

```bash
make schemas
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/clipboard-manager@dileepa.dev
```

The link destination must not already exist. On Wayland, log out and in when a fresh Shell process is required. Toggling the extension exercises lifecycle behavior but does not reliably reload imported modules. Do not use `gnome-shell --replace` to reload a Wayland session.

```bash
gnome-extensions enable clipboard-manager@dileepa.dev
gnome-extensions info clipboard-manager@dileepa.dev
gnome-extensions prefs clipboard-manager@dileepa.dev
gnome-extensions disable clipboard-manager@dileepa.dev
```

Use Looking Glass and `journalctl -f -o cat /usr/bin/gnome-shell` for diagnostics. Never log clipboard text or pass provider error messages through to Shell logs; they may include content. Test fixtures and screenshots must use synthetic text.

## GNOME compatibility

GNOME 51 / Wayland is required and tested. Metadata also lists GNOME 46 and 50; they were not separately re-tested for this release. The GNOME 51 code keeps `disable()` synchronous, avoids the removed St `vertical` property, uses modern input controllers where available, and calls popup menu open/close without obsolete animation arguments. Compatibility fallbacks are restricted to the older APIs that this extension uses.

Keep normal version validation enabled. The [GNOME 51 porting guide](https://gjs.guide/extensions/upgrading/gnome-shell-51.html) and [extension review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) are the upstream references. Static checks and a headless smoke test do not establish full desktop compatibility.

## Capture and history rules

Only the normal CLIPBOARD selection is observed. Prefer `image/png` when offered, then UTF-8 plain text, `UTF8_STRING`, and `text/plain`, then `image/jpeg`, `image/webp`, `image/gif`, and `image/bmp`/`image/x-bmp` (only those an installed GdkPixbuf loader can decode). Non-PNG images come last because spreadsheets and office suites offer bitmap renderings of copied text; do not poll or import the pre-existing selection on enable/unlock. The Meta transfer reads at most the appropriate text/image limit plus one byte, with cancellation and a three-second timeout covering retrieval and image validation. Invalid UTF-8, empty/NUL-containing text, unsupported content, and over-limit values are ignored. Advertised KDE password-manager hints cause capture to be skipped for text and images; this cannot detect arbitrary secrets.

Validate PNG signature, IHDR dimensions, encoded size, and pixel limits before asynchronous scaled GdkPixbuf decoding. For JPEG (SOF marker), WebP (VP8/VP8L/VP8X), GIF (logical screen), and BMP (DIB header), read dimensions from the header and apply the same limits before decoding; then decode with `new_from_stream_async()`, apply embedded orientation, and encode PNG with `save_to_streamv_async()`, so the work runs in GdkPixbuf worker threads. The converted PNG then goes through the same PNG validation. Store original PNG bytes as immutable base64 in the model; re-copy using `St.Clipboard.set_content()` with `image/png`. Own thumbnail textures per row using `St.ImageContent`, cancel pending decode on row destruction, and avoid the global icon cache for private image data. GNOME 51's explicit Cogl context is passed to `set_bytes()` while retaining the older signature fallback.

The panel icon is a `system-status-icon` inside a `panel-status-indicators-box`, the same structure as GNOME's own indicators and AppIndicator icons. Ubuntu enables AppIndicator's compact mode, which uses 10px button padding and no extra icon padding or margin; `.clipboard-indicator` uses the same values. In a headless GNOME 51 Yaru session the clipboard button and an exact replica of a compact-mode AppIndicator button both measure 36 px at 100% scaling.

Every owner event invalidates the previous generation, including owner removal and non-text/secret selections. Pause, deletion, clear-history, setting limit changes, and teardown invalidate pending capture. Re-copy suppresses synchronous self-generated events; exact deduplication is the second defense against feedback loops.

Pins group at the top but preserve independent recency. Automatic additions evict only unpinned entries; if there is insufficient unpinned capacity, reject the addition without partially evicting. User-requested text-size reductions remove oversized text entries while retaining images; count reductions remove oldest unpinned items, then oldest pins if needed. Total text is limited to 4 MiB, each PNG to 16 MiB/32 megapixels/16,384 pixels per dimension, and mixed history to 32 MiB. Only 50 rows are rendered at once, with search covering the complete history and image type/dimensions rather than OCR.

## Persistence and teardown

Saved history is encrypted by `SealedBackend`, which sits between `Persistence` and `FileBackend`. File layout: `GCMSEAL1` magic (8 bytes), random nonce (12), ChaCha20 ciphertext of the version 2 JSON document, then an HMAC-SHA256 tag (32) over everything before it. The 64-byte key (32-byte cipher key followed by a 32-byte MAC key) comes from `/dev/urandom` and is stored hex-encoded in the default libsecret collection under schema `dev.dileepa.ClipboardManager.HistoryKey`. The tag is verified (constant-time comparison) before decryption. Encryption and MAC work run in idle-priority slices of about 256 KiB/1 MiB so the Shell stays responsive. libsecret is imported lazily: if it is missing or the keyring is locked, loads and saves fail through the normal error path and nothing is written in plaintext. `remove()` deletes the sealed and legacy files, then clears the key (best effort). The ChaCha20 rounds are written out with local variables, which is roughly 13x faster in GJS than a generic quarter-round helper (about 125 ms for 16 MiB).

Memory-only is the default. The storage backend accepts an explicit directory so tests never touch the real history location. Opt-in storage uses a versioned document, bounded reads, atomic private replacements without backups, and a private directory. Version 2 supports base64 PNG records; version 1 text records remain readable. The 64 MiB storage envelope covers bounded mixed content plus JSON/base64 overhead. Decode and validate data before merging it with current history; current entries win when a load races with capture. Destructive actions invalidate pending loads, including before storage initialization.

Serialize all saves and deletes. Coalesce queued snapshots, but do not allow an older in-flight save to complete after the final delete. Closing detaches listeners and cancels loading immediately. The final bounded storage transaction drains without UI references; the next enable waits for it. This intentionally preserves the latest clear/delete/save without making `disable()` asynchronous or blocking Shell. Gio operations have timeouts, errors are contained, and recent writes can be lost after a process crash or storage failure.

## Automated and runtime checks

`make check` runs pure model/controller tests, real GJS storage tests in temporary directories, transfer-adapter tests when Shell libraries are installed, metadata/schema checks, and two identical package builds. GitHub Actions runs these checks and uploads a development ZIP. Helpers do not manipulate the user's clipboard.

`/usr/bin/python3 scripts/runtime-test.py` is an optional GNOME 51 integration test for the local Linux environment. It unpacks the built ZIP into a temporary XDG data directory and starts a private D-Bus broker, a private unlocked GNOME Keyring (throwaway password, files in the temporary directory), and a headless Wayland compositor. It resets `XDG_DATA_DIRS` and removes sandbox overrides such as `GSETTINGS_SCHEMA_DIR`, so it also works from editors installed as snaps. A temporary helper extension permits inspection solely on that private bus; it is excluded from product packages. Tests cover capture, menu behavior, storage, lifecycle, and preferences. Logs/screenshots remain under the printed `/tmp/clipboard-shell-test-*` directory. The harness disables auto-start of unrelated D-Bus services and terminates its own processes on exit.

Record results and gaps in [TESTING.md](TESTING.md). Release acceptance still requires real applications, lock/unlock, suspend/resume, accessibility, themes/scaling, extended performance tests, and regression coverage on every advertised Shell version. Follow [VERSIONING.md](../VERSIONING.md) after all gates pass.

## Snippets, expiry, and About

| Module | Responsibility |
| --- | --- |
| `snippets.js` | Pure snippet validation (≤100 snippets, names ≤80 characters, text ≤64 KiB), encoding, and filtering |
| `snippetStore.js` | Shell side: reads `snippets.sealed` and reloads on file changes; never writes |
| `snippetsPage.js` | Preferences page and the only snippet writer (serialized writes; never overwrites an unreadable file) |
| `sealed.js` | `snippetsBackend()` uses its own file and keyring schema (`dev.dileepa.ClipboardManager.SnippetsKey`) |
| `about.js` | Shared About page (same file in all three extensions) |

History entries carry a `copied` time (milliseconds), refreshed when the same
content is copied again and saved with persisted history. Older saved entries
without a time start their age when loaded; invalid times are rejected.
`History.expire()` removes unpinned entries older than the limit; a one-minute
timer and the `expire-after-hours` setting drive it. `disable()` calls
`clearUnpinned()` when `Main.sessionMode.isLocked` and `clear-on-lock` are set,
before the final save drains.

## History row height

History and snippet rows use `ClipboardRow`, a `PopupBaseMenuItem` whose
minimum height equals its natural height. When the list is taller than its
scroll area, the layout otherwise allocates rows at their minimum height (the
theme's 1.5em button minimum), clipping the capture-time line and thumbnails
instead of scrolling.

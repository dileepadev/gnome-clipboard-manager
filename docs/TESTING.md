# Verification

The initial v1.0.0 implementation is a development preview. These results record the coverage actually exercised; [issue #1](https://github.com/dileepadev/gnome-clipboard-manager/issues/1) remains the release tracker.

## Environment

Checked on 2026-11-13 with Ubuntu 26.10, GNOME Shell 51.0, GJS 1.90.0, GTK 4.24, libadwaita 1.10, and Node.js 26.13.1. CI is configured for Node.js 22. GNOME 46 and 50 are metadata-enabled development targets and have not been runtime-tested here.

## Automated checks

`make check` passes:

- 53 pure behavior tests: capture-time descriptions (just now, today, yesterday, this year, older, New Year boundary); snippet validation, limits, and filtering; copy times, expiry, and clear-unpinned; ChaCha20 against the RFC 8439 section 2.4.2 vector, sliced versus single-pass encryption, sealed-layout parsing and constant-time tag comparison, exact UTF-8 text, limits, ordering/search/pins, eviction, PNG metadata and size/pixel guards, mixed-history limits, image deduplication/search, JPEG/WebP/GIF/BMP header dimension and decompression-bomb guards, capture-type priority for image-only versus text sources, version 1 text migration/version 2 image persistence, async capture generations, pause/clear/teardown, self-write suppression, persistence opt-in/off, load/write races, startup clear across enable cycles, close draining/barriers, and error containment.
- Real GJS encrypted-persistence checks with an in-memory key store: legacy plaintext migration and removal, no plaintext on disk, 0600 sealed file, fresh nonce per save, multi-slice image/text round trip, tamper/wrong-key/missing-key rejection, no write when the keyring is unavailable, and file plus key removal. A separate manual check confirmed libsecret store/lookup/clear against the real login keyring with a throwaway schema.
- Real GJS/Gio storage checks in temporary directories: UTF-8 and PNG/pin round trips, 0700 directory/0600 file permissions, atomic replacement without backups, idempotent deletion, symlinked-directory rejection, coalesced writes, final deletion, and close/save ordering.
- GJS transfer-adapter checks using an in-memory provider: UTF-8 text, actual PNG decoding, real JPEG/WebP/BMP/GIF decoding and conversion to PNG, maximum transfer size, invalid/oversized image rejection, cancellation, and initialization-failure cleanup. These do not access the desktop clipboard. On systems using sandboxed Glycin decoders, these checks require an environment that permits the decoder worker to run.
- JavaScript syntax, metadata, strict schema compilation, a memory-only default from the extracted package, expected ZIP contents, and byte-for-byte reproducibility across two package builds.

`make pack` produces `dist/clipboard-manager@dileepa.dev.zip` from a runtime allowlist. Tests, screenshots, documentation, local tooling, and clipboard data are excluded. Python helper scripts also pass byte compilation.

## GNOME 51 / Wayland runtime smoke test

`/usr/bin/python3 scripts/runtime-test.py` passes (re-run 2026-11-13 with the image-format, panel-spacing, and encryption changes) using the packaged ZIP in a private headless compositor, private D-Bus broker, a private unlocked GNOME Keyring, temporary XDG directories, and synthetic text. Normal extension version validation stays enabled.

| Area | Observed result |
| --- | --- |
| Clean package discovery/enable | Passed with compiled schemas from the ZIP |
| Native Meta selection events | Text captured, including Unicode and multiple lines |
| External GTK Wayland client | Its copy is captured; it reads a history entry copied back by Shell |
| PNG screenshots | Native Wayland PNG capture, visible thumbnail, byte-identical binary copy-back, pins, and pause controls pass |
| Panel spacing | Packaged run: panel button 36 px with a 16 px icon at 100% scaling. A separate Yaru `ubuntu`-mode run measured the clipboard button and an exact replica of a compact-mode AppIndicator button (as used for ChatGPT/Claude) at 36 px each |
| History UI | Search, pinning, stable rows, copy-back deduplication, delete/clear, and releasing deleted hidden image thumbnails passed |
| Pause/resume | Paused copies ignored and not imported on resume |
| Optional persistence | Encrypted file (`GCMSEAL1` header, no plaintext clipboard text) created on opt-in with the key in the private keyring; file removed after clear/off; prior writes cannot undo deletion |
| Lifecycle | Ten direct disable/enable cycles plus extension-manager enable/disable; no duplicate panel indicator |
| Preferences | Live two-way settings, shortcut disable/capture, and three open/close cycles passed |
| Visual inspection | Menu and preferences rendered successfully; screenshots use synthetic text |

The test runs with `--no-x11` and does not simulate a full login session. Missing GDM, logind/AccountsService, portal, and other system-service warnings are expected from the isolated Shell. Extension-related errors are checked separately; no extension-attributable errors were observed in the successful run. This does not prove the absence of leaks over long sessions. The harness clears sandbox overrides such as `GSETTINGS_SCHEMA_DIR` (set by editors installed as snaps), which otherwise point GNOME Shell at outdated schemas and make it abort at startup.

Runtime artifacts are printed under `/tmp/clipboard-shell-test-*`. [Menu screenshot](../assets/menu.png) is captured directly from this private Shell. The test-only helper that allows inspection on the private bus is never included in the extension ZIP and does not alter the real Shell's settings.

## Desktop use

Tested on GNOME 51 (Wayland), in daily use on a desktop and in isolated headless sessions. GNOME 46 and 50 stay listed in metadata but were not separately re-tested for this release. The extension is confirmed working in daily use on a GNOME 51 desktop
(Wayland, Dash-to-Panel); only the release steps in issue #1 remain.

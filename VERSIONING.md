# Versioning

Clipboard Manager uses `MAJOR.MINOR.PATCH` release names and Git tags such as `v1.0.1`.

- **MAJOR**: incompatible behavior, settings, or stored-history format changes.
- **MINOR**: backward-compatible features.
- **PATCH**: fixes and small improvements.

Published releases, their notes, and the install ZIPs are on the [GitHub releases page](https://github.com/dileepadev/gnome-clipboard-manager/releases).

## GNOME extension metadata

Git release tags and GNOME submission versions serve different purposes. Follow the [GNOME metadata guidance](https://gjs.guide/extensions/overview/anatomy.html#metadata-json-required): use a valid `version-name` for the user-visible release, and let extensions.gnome.org manage its integer `version`. Never use a semantic-version string in the integer `version` field.

Use major Shell version strings such as `"51"` in `shell-version`; record tested point releases such as 50.1 in the compatibility matrix. Metadata enables validation, while live session results establish the support claim.

This project is a GJS extension. There is no `package.json` release version to update.

## Release process

1. Complete the tracking issue's implementation and acceptance criteria.
2. Run automated checks and the documented live GNOME compatibility matrix, including GNOME 51 / Wayland with normal version validation enabled.
3. Update metadata, README, development documentation, and the changelog with the final behavior, tested environments, and known limitations.
4. Build an extension ZIP with the required runtime files, compiled schemas/translations as applicable, and license notices. Exclude development files and clipboard data. Verify installation from the ZIP in a clean test profile.
5. After review, commit the release changes, tag `v1.0.1`, and publish GitHub release notes with the verified installable asset.
6. Start a new `Unreleased` changelog section and update the release issue with results.

Pre-release Git tags may use names such as `v1.0.1-beta.1`; metadata `version-name` must follow GNOME's allowed format. See the [GitHub issues](https://github.com/dileepadev/gnome-clipboard-manager/issues) for release planning.

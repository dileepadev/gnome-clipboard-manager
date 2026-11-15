// SPDX-License-Identifier: MIT

export const TEXT_TYPES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain'];
export const IMAGE_TYPES = ['image/png'];
// Captured only when the source offers no text: apps such as spreadsheets offer
// bitmap renderings of copied text, and the text is what the user meant to copy.
export const CONVERTED_IMAGE_TYPES = ['image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/x-bmp'];
export const SENSITIVE_TYPES = ['x-kde-passwordManagerHint'];

/**
 * Pick the representation to capture. Screenshot providers may also offer text,
 * so PNG wins; other image formats are used only for image-only sources.
 */
export function chooseType(types, convertedImageTypes = CONVERTED_IMAGE_TYPES) {
    const offered = candidates => candidates.find(candidate => types.includes(candidate));
    return offered(IMAGE_TYPES) ?? offered(TEXT_TYPES) ?? offered(convertedImageTypes) ?? null;
}

/** Race protection independent of Shell; the adapter owns actual I/O. */
export class CaptureController {
    constructor({read, accept, failed = () => {}, convertedImageTypes = CONVERTED_IMAGE_TYPES}) {
        this._read = read;
        this._convertedImageTypes = convertedImageTypes;
        this._accept = accept;
        this._failed = failed;
        this._generation = 0;
        this._pending = null;
        this._paused = false;
        this._destroyed = false;
        this._writing = false;
    }

    invalidate() {
        this._generation++;
        this._pending?.cancel();
        this._pending = null;
    }

    setPaused(paused) {
        this._paused = paused;
        this.invalidate();
    }

    async changed(types, hasOwner = true) {
        this.invalidate();
        if (this._destroyed || this._paused || this._writing || !hasOwner ||
            SENSITIVE_TYPES.some(type => types.includes(type)))
            return;
        const type = chooseType(types, this._convertedImageTypes);
        if (!type)
            return;
        const generation = this._generation;
        try {
            const request = this._read(type);
            this._pending = request;
            const content = await request.promise;
            if (generation === this._generation && !this._destroyed && !this._paused)
                this._accept(content);
        } catch {
            if (generation === this._generation && !this._destroyed)
                this._failed();
        } finally {
            if (generation === this._generation)
                this._pending = null;
        }
    }

    write(text, writer) {
        this.invalidate();
        this._writing = true;
        try {
            writer(text);
        } finally {
            this._writing = false;
        }
    }

    destroy() {
        this._destroyed = true;
        this.invalidate();
        this._read = null;
        this._accept = null;
        this._failed = null;
    }
}

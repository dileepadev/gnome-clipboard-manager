// SPDX-License-Identifier: MIT

import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {CaptureController, CONVERTED_IMAGE_TYPES} from './capture.js';
import {isImage, MAX_IMAGE_BYTES} from './image.js';
import {readImage} from './images.js';

const READ_TIMEOUT_SECONDS = 3;

/** Only offer conversion for formats an installed GdkPixbuf loader can decode. */
function decodableImageTypes() {
    const available = new Set(GdkPixbuf.Pixbuf.get_formats().flatMap(format => format.get_mime_types()));
    return CONVERTED_IMAGE_TYPES.filter(type => available.has(type));
}

/** Bounded Meta transfer instead of St.get_text's unlimited, uncancellable read. */
export function readSelection(selection, type, maxBytes) {
    const cancellable = new Gio.Cancellable();
    const output = Gio.MemoryOutputStream.new_resizable();
    let timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
        READ_TIMEOUT_SECONDS, () => {
            timeout = 0;
            cancellable.cancel();
            return GLib.SOURCE_REMOVE;
        });
    const removeTimeout = () => {
        if (timeout) {
            GLib.Source.remove(timeout);
            timeout = 0;
        }
    };
    const promise = new Promise((resolve, reject) => {
        try {
            selection.transfer_async(Meta.SelectionType.SELECTION_CLIPBOARD,
                type, maxBytes + 1, output, cancellable, (source, result) => {
                    try {
                        source.transfer_finish(result);
                        output.close(null);
                        const bytes = output.steal_as_bytes().get_data();
                        if (bytes.length > maxBytes)
                            resolve(null);
                        else if (type.startsWith('image/'))
                            readImage(bytes, cancellable, type).then(resolve,
                                () => reject(new Error('Clipboard image could not be read')));
                        else
                            resolve(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
                    } catch {
                        // Never include transfer errors: providers can include content.
                        reject(new Error('Clipboard content could not be read'));
                    }
                });
        } catch {
            reject(new Error('Clipboard transfer could not start'));
        }
    }).finally(() => {
        removeTimeout();
        output.close(null);
    });
    return {promise, cancel() {
        removeTimeout();
        cancellable.cancel();
    }};
}

export class ClipboardWatcher {
    constructor(history, onFailure = () => {}) {
        this._history = history;
        this._selection = global.display.get_selection();
        this._controller = new CaptureController({
            read: type => readSelection(this._selection, type,
                type.startsWith('image/') ? MAX_IMAGE_BYTES : history.maxEntryBytes),
            accept: content => history.add(content),
            failed: onFailure,
            convertedImageTypes: decodableImageTypes(),
        });
        this._signal = this._selection.connect('owner-changed',
            (_selection, type, owner) => {
                if (type !== Meta.SelectionType.SELECTION_CLIPBOARD)
                    return;
                const types = owner ? this._selection.get_mimetypes(type) : [];
                this._controller.changed(types ?? [], Boolean(owner));
            });
        // Deliberately do not read the clipboard present at enable/unlock.
    }

    setPaused(paused) {
        this._controller.setPaused(paused);
    }

    invalidate() {
        this._controller.invalidate();
    }

    copy(entry) {
        this._controller.write(entry, value => {
            const clipboard = St.Clipboard.get_default();
            if (isImage(value)) {
                clipboard.set_content(St.ClipboardType.CLIPBOARD, 'image/png',
                    new GLib.Bytes(GLib.base64_decode(value.data)));
            } else {
                clipboard.set_text(St.ClipboardType.CLIPBOARD,
                    typeof value === 'string' ? value : value.text);
            }
        });
    }

    destroy() {
        this._selection.disconnect(this._signal);
        this._controller.destroy();
        this._selection = null;
        this._history = null;
    }
}

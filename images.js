// SPDX-License-Identifier: MIT

import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {imageInfo, pngInfo, sourceImageInfo} from './image.js';

/** Decode off the Shell main thread, at a bounded preview size. */
function decode(bytes, cancellable) {
    const stream = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(bytes));
    return new Promise((resolve, reject) => {
        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, 96, 64, true,
            cancellable, (_source, result) => {
                try {
                    const pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(result);
                    if (cancellable.is_cancelled())
                        throw new Error('Cancelled image');
                    resolve(pixbuf);
                } catch {
                    reject(new Error('PNG could not be decoded'));
                } finally {
                    stream.close(null); // Memory stream: no filesystem I/O.
                }
            });
    });
}

function finishStream(stream) {
    try {
        stream.close(null); // Memory stream: no filesystem I/O.
    } catch {}
}

/** Decode a JPEG/WebP/GIF/BMP and re-encode it as PNG, both in GdkPixbuf worker threads. */
function convertToPng(bytes, cancellable) {
    const input = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(bytes));
    return new Promise((resolve, reject) => {
        GdkPixbuf.Pixbuf.new_from_stream_async(input, cancellable, (_source, result) => {
            let pixbuf;
            try {
                pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(result);
                pixbuf = pixbuf.apply_embedded_orientation() ?? pixbuf;
            } catch {
                reject(new Error('Image could not be decoded'));
                return;
            } finally {
                finishStream(input);
            }
            const output = Gio.MemoryOutputStream.new_resizable();
            pixbuf.save_to_streamv_async(output, 'png', [], [], cancellable, (_pixbuf, saved) => {
                try {
                    GdkPixbuf.Pixbuf.save_to_stream_finish(saved);
                    output.close(null);
                    resolve(output.steal_as_bytes().get_data());
                } catch {
                    finishStream(output);
                    reject(new Error('Image could not be converted'));
                }
            });
        });
    });
}

/**
 * Validate clipboard image bytes and return a PNG history entry, or null when the
 * image is malformed or over the limits. Non-PNG formats are converted to PNG so
 * history, persistence, and copy-back stay in one universally pasteable format.
 */
export async function readImage(bytes, cancellable, mimeType = 'image/png') {
    if (mimeType !== 'image/png') {
        if (!sourceImageInfo(bytes, mimeType))
            return null;
        bytes = await convertToPng(bytes, cancellable);
        if (cancellable.is_cancelled())
            throw new Error('Cancelled image');
    }
    const info = pngInfo(bytes);
    if (!info)
        return null;
    await decode(bytes, cancellable);
    return {type: 'image', mimeType: 'image/png', data: GLib.base64_encode(bytes), ...info};
}

export function loadThumbnail(entry, cancellable) {
    if (!imageInfo(entry.data))
        return Promise.reject(new Error('Invalid image'));
    return decode(GLib.base64_decode(entry.data), cancellable);
}

// SPDX-License-Identifier: MIT
// Tests the transfer adapter with an in-memory provider, never a real selection.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {readSelection} from '../clipboard.js';
import {isImage} from '../image.js';
import {BLUE_PNG, GREEN_BMP, GREEN_JPEG, GREEN_WEBP, ONE_PIXEL_GIF} from './fixtures.js';

function provider(text, delay = 0) {
    let transferred = 0;
    return {
        get transferred() { return transferred; },
        transfer_async(_type, _mime, limit, output, cancellable, callback) {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                if (!cancellable.is_cancelled()) {
                    const bytes = (typeof text === 'string'
                        ? new TextEncoder().encode(text) : text).slice(0, limit);
                    output.write_all(bytes, null);
                    transferred = bytes.length;
                }
                callback(this, cancellable);
                return GLib.SOURCE_REMOVE;
            });
        },
        transfer_finish(cancellable) {
            if (cancellable.is_cancelled())
                throw new Gio.IOErrorEnum({code: Gio.IOErrorEnum.CANCELLED, message: 'Cancelled'});
            return true;
        },
    };
}

async function run() {
    const unicode = 'synthetic සිංහල\n🙂';
    if (await readSelection(provider(unicode), 'text/plain', 1024).promise !== unicode)
        throw new Error('UTF-8 transfer failed');
    const large = provider('x'.repeat(10000));
    if (await readSelection(large, 'text/plain', 1024).promise !== null || large.transferred !== 1025)
        throw new Error('Transfer was not bounded');
    const request = readSelection(provider('synthetic', 10), 'text/plain', 1024);
    request.cancel();
    let cancelled = false;
    try {
        await request.promise;
    } catch {
        cancelled = true;
    }
    if (!cancelled)
        throw new Error('Cancelled transfer accepted');
    const image = await readSelection(provider(GLib.base64_decode(BLUE_PNG)), 'image/png', 1024).promise;
    if (image?.type !== 'image' || image.data !== BLUE_PNG || image.width !== 160 || image.height !== 90)
        throw new Error('PNG transfer and validation failed');
    const invalid = await readSelection(provider(new Uint8Array([1, 2, 3])), 'image/png', 1024).promise;
    if (invalid !== null)
        throw new Error('Invalid PNG was accepted');
    const oversized = await readSelection(provider(GLib.base64_decode(BLUE_PNG)), 'image/png', 64).promise;
    if (oversized !== null)
        throw new Error('Oversized image accepted');
    let startupFailed = false;
    try {
        await readSelection({transfer_async() { throw new Error('Synthetic startup failure'); }},
            'image/png', 1024).promise;
    } catch {
        startupFailed = true;
    }
    if (!startupFailed)
        throw new Error('Transfer initialization failure not contained');
    for (const [type, data, width, height] of [
        ['image/jpeg', GREEN_JPEG, 40, 30],
        ['image/webp', GREEN_WEBP, 40, 30],
        ['image/bmp', GREEN_BMP, 40, 30],
        ['image/gif', ONE_PIXEL_GIF, 1, 1],
    ]) {
        const converted = await readSelection(provider(GLib.base64_decode(data)), type,
            1024 * 1024).promise;
        const png = converted && GLib.base64_decode(converted.data);
        if (!isImage(converted) || converted.width !== width || converted.height !== height ||
            png[1] !== 0x50 || png[2] !== 0x4E || png[3] !== 0x47)
            throw new Error(`${type} was not converted to PNG`);
    }
    const truncated = await readSelection(provider(GLib.base64_decode(GREEN_JPEG).slice(0, 8)),
        'image/jpeg', 1024 * 1024).promise;
    if (truncated !== null)
        throw new Error('Truncated JPEG accepted');
    print('PASS: GJS JPEG/WebP/BMP/GIF to PNG conversion and header rejection.');
    print('PASS: GJS bounded text/PNG transfer, image decoding, cancellation, rejection, and initialization failure cleanup.');
}

const loop = GLib.MainLoop.new(null, false);
let failed = false;
run().catch(error => {
    logError(error);
    failed = true;
}).finally(() => loop.quit());
loop.run();
if (failed)
    System.exit(1);

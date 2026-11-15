// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {History, decodeHistory, encodeHistory} from '../history.js';
import {imageInfo, MAX_HISTORY_BYTES, MAX_IMAGE_BYTES, pngInfo, sourceImageInfo} from '../image.js';
import {BLUE_PNG, GREEN_BMP, GREEN_JPEG, GREEN_WEBP, ONE_PIXEL_GIF, RED_PNG} from './fixtures.js';

const image = data => ({type: 'image', mimeType: 'image/png', data});

test('PNG metadata is validated before decoding, including pixel and byte limits', () => {
    assert.deepEqual(imageInfo(BLUE_PNG), {width: 160, height: 90,
        bytes: Buffer.from(BLUE_PNG, 'base64').length});
    for (const invalid of ['', 'not base64!', BLUE_PNG.slice(1), 'A===', 'AAAA=AAA'])
        assert.equal(imageInfo(invalid), null);
    const bytes = Buffer.from(BLUE_PNG, 'base64');
    assert.equal(pngInfo(bytes, MAX_IMAGE_BYTES + 1), null);
    const bomb = Buffer.from(bytes);
    bomb.writeUInt32BE(16384, 16);
    bomb.writeUInt32BE(16384, 20);
    assert.equal(pngInfo(bomb), null);
    bytes[0] = 0;
    assert.equal(pngInfo(bytes), null);
});

test('mixed history retains image bytes, groups pins, deduplicates, and searches dimensions', () => {
    const history = new History();
    history.add('text note');
    assert.equal(history.add(image(BLUE_PNG)), true);
    const blue = history.entries().find(entry => entry.type === 'image');
    history.togglePin(blue.id);
    history.add(image(RED_PNG));
    history.add(image(BLUE_PNG));
    assert.equal(history.size, 3);
    assert.equal(history.entries()[0].id, blue.id);
    assert.equal(history.get(blue.id).pinned, true);
    assert.equal(history.get(blue.id).data, BLUE_PNG);
    assert.equal(history.entries('screenshot').length, 2);
    assert.equal(history.entries('160')[0].id, blue.id);
    assert.equal(history.entries('text note').length, 1);
});

test('text limits do not discard screenshots, while count limits include images', () => {
    const history = new History({limit: 2, maxEntryBytes: 2048});
    history.add(image(BLUE_PNG));
    const id = history.entries()[0].id;
    history.togglePin(id);
    history.add('x'.repeat(1500));
    history.configure(2, 1024);
    assert.equal(history.size, 1);
    assert.equal(history.get(id).data, BLUE_PNG);
    history.add(image(RED_PNG));
    history.add('new text');
    assert.equal(history.size, 2);
    assert.equal(history.get(id).pinned, true);
    assert.equal(history.entries().some(entry => entry.data === RED_PNG), false);
});

test('images share a bounded total budget and full pinned history rejects additions atomically', () => {
    const padded = base64 => {
        const bytes = Buffer.alloc(MAX_IMAGE_BYTES);
        Buffer.from(base64, 'base64').copy(bytes);
        return image(bytes.toString('base64'));
    };
    const history = new History();
    for (const value of [padded(BLUE_PNG), padded(RED_PNG)]) {
        assert.equal(history.add(value), true);
        history.togglePin(history.entries().find(entry => entry.data === value.data).id);
    }
    assert.equal(history.bytes, MAX_HISTORY_BYTES);
    assert.equal(history.add('no room'), false);
    assert.equal(history.size, 2);
    assert.equal(history.bytes, MAX_HISTORY_BYTES);
});

test('version 2 persists images and pins; existing version 1 text history still loads', () => {
    const history = new History();
    history.add('legacy text');
    history.add(image(BLUE_PNG));
    history.togglePin(history.entries()[0].id);
    const snapshot = history.snapshot();
    assert.equal(JSON.parse(encodeHistory(snapshot)).version, 2);
    const restored = new History();
    restored.merge(decodeHistory(encodeHistory(snapshot)));
    assert.deepEqual(restored.snapshot(), snapshot);
    assert.deepEqual(decodeHistory('{"version":1,"entries":[{"text":"legacy","pinned":true}]}'),
        [{text: 'legacy', pinned: true}]);
    const invalid = {...snapshot[0], width: 999999};
    assert.throws(() => decodeHistory(encodeHistory([invalid])));
    assert.throws(() => decodeHistory(JSON.stringify({version: 1, entries: [snapshot[0]]})));
});

test('malformed image records are not stored; clear and delete remove binary payloads', () => {
    const history = new History();
    assert.equal(history.add(image('bad data')), false);
    assert.equal(history.add({type: 'image', mimeType: 'image/jpeg', data: BLUE_PNG}), false);
    history.add(image(BLUE_PNG));
    const id = history.entries()[0].id;
    history.remove(id);
    assert.equal(history.size, 0);
    assert.equal(history.bytes, 0);
    history.add(image(RED_PNG));
    history.clear();
    assert.deepEqual(history.snapshot(), []);
});

test('JPEG, WebP, GIF, and BMP dimensions are read from headers before decoding', () => {
    const bytes = base64 => new Uint8Array(Buffer.from(base64, 'base64'));
    for (const [mimeType, data, width, height] of [
        ['image/jpeg', GREEN_JPEG, 40, 30],
        ['image/webp', GREEN_WEBP, 40, 30],
        ['image/bmp', GREEN_BMP, 40, 30],
        ['image/x-bmp', GREEN_BMP, 40, 30],
        ['image/gif', ONE_PIXEL_GIF, 1, 1],
    ]) {
        const info = sourceImageInfo(bytes(data), mimeType);
        assert.deepEqual(info, {width, height, bytes: bytes(data).length}, mimeType);
        assert.equal(sourceImageInfo(bytes(data), 'image/tiff'), null);
        assert.equal(sourceImageInfo(bytes(data).slice(0, 8), mimeType), null);
        assert.equal(sourceImageInfo(bytes(data), mimeType, MAX_IMAGE_BYTES + 1), null);
    }
    assert.equal(sourceImageInfo(bytes(GREEN_JPEG), 'image/webp'), null);
    const gifBomb = bytes(ONE_PIXEL_GIF);
    gifBomb.set([0xFF, 0xFF, 0xFF, 0xFF], 6); // 65535 x 65535
    assert.equal(sourceImageInfo(gifBomb, 'image/gif'), null);
    const bmpBomb = Buffer.from(GREEN_BMP, 'base64');
    bmpBomb.writeInt32LE(10000, 18);
    bmpBomb.writeInt32LE(-10000, 22); // Top-down BMP: 100 megapixels.
    assert.equal(sourceImageInfo(new Uint8Array(bmpBomb), 'image/bmp'), null);
    bmpBomb.writeInt32LE(-30, 22);
    bmpBomb.writeInt32LE(40, 18);
    assert.equal(sourceImageInfo(new Uint8Array(bmpBomb), 'image/bmp').height, 30);
});

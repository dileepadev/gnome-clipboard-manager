// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {CaptureController, chooseType} from '../capture.js';

const TEXT = ['text/plain;charset=utf-8'];

function fixture() {
    const requests = [];
    const accepted = [];
    let failures = 0;
    const controller = new CaptureController({
        read(type) {
            let resolve, reject;
            const promise = new Promise((yes, no) => {
                resolve = yes;
                reject = no;
            });
            const request = {type, promise, resolve, reject, cancelled: false,
                cancel() { this.cancelled = true; }};
            requests.push(request);
            return request;
        },
        accept: value => accepted.push(value),
        failed: () => failures++,
    });
    return {controller, requests, accepted, failures: () => failures};
}

test('out-of-order results never overwrite a more recent clipboard change', async () => {
    const f = fixture();
    const old = f.controller.changed(TEXT);
    const fresh = f.controller.changed(TEXT);
    assert.equal(f.requests[0].cancelled, true);
    f.requests[1].resolve('latest');
    f.requests[0].resolve('stale');
    await Promise.all([old, fresh]);
    assert.deepEqual(f.accepted, ['latest']);
});

for (const transition of ['pause', 'clear', 'destroy', 'owner gone', 'non-text', 'secret']) {
    test(`${transition} rejects pending capture`, async () => {
        const f = fixture();
        const pending = f.controller.changed(TEXT);
        if (transition === 'pause')
            f.controller.setPaused(true);
        else if (transition === 'clear')
            f.controller.invalidate();
        else if (transition === 'destroy')
            f.controller.destroy();
        else if (transition === 'owner gone')
            await f.controller.changed([], false);
        else if (transition === 'non-text')
            await f.controller.changed(['application/octet-stream']);
        else
            await f.controller.changed([...TEXT, 'x-kde-passwordManagerHint']);
        f.requests[0].resolve('must not capture');
        await pending;
        assert.deepEqual(f.accepted, []);
        assert.equal(f.requests[0].cancelled, true);
    });
}

test('pause/resume does not import copies made during the paused interval', async () => {
    const f = fixture();
    f.controller.setPaused(true);
    await f.controller.changed(TEXT);
    f.controller.setPaused(false);
    assert.equal(f.requests.length, 0);
    const next = f.controller.changed(TEXT);
    f.requests[0].resolve('new copy');
    await next;
    assert.deepEqual(f.accepted, ['new copy']);
});

test('copy-back suppresses synchronous owner events, including while paused', async () => {
    const f = fixture();
    let written;
    f.controller.write('synthetic', text => {
        written = text;
        f.controller.changed(TEXT);
    });
    f.controller.setPaused(true);
    f.controller.write('again', text => { written = text; });
    assert.equal(written, 'again');
    assert.equal(f.requests.length, 0);
});

test('an external copy after copy-back can still be captured', async () => {
    const f = fixture();
    f.controller.write('one', () => {});
    const next = f.controller.changed(['UTF8_STRING']);
    f.requests[0].resolve('external');
    await next;
    assert.deepEqual(f.accepted, ['external']);
});

test('provider failures are contained; cancelled failures are silent', async () => {
    const f = fixture();
    const first = f.controller.changed(TEXT);
    const next = f.controller.changed(TEXT);
    f.requests[0].reject(new Error('synthetic provider error'));
    f.requests[1].reject(new Error('synthetic provider error'));
    await Promise.all([first, next]);
    assert.equal(f.failures(), 1);
});

test('PNG screenshots are preferred over a provider text representation', async () => {
    const f = fixture();
    const pending = f.controller.changed([...TEXT, 'image/png']);
    assert.equal(f.requests[0].type, 'image/png');
    const image = {type: 'image', mimeType: 'image/png', data: 'synthetic'};
    f.requests[0].resolve(image);
    await pending;
    assert.deepEqual(f.accepted, [image]);
});

test('pause and sensitive hints also suppress image capture', async () => {
    const f = fixture();
    await f.controller.changed(['image/png', 'x-kde-passwordManagerHint']);
    assert.equal(f.requests.length, 0);
    const pending = f.controller.changed(['image/png']);
    f.controller.setPaused(true);
    f.requests[0].resolve({type: 'image'});
    await pending;
    assert.deepEqual(f.accepted, []);
});

test('other image formats are captured only from image-only sources', () => {
    assert.equal(chooseType(['image/jpeg']), 'image/jpeg');
    assert.equal(chooseType(['image/bmp', 'image/webp']), 'image/webp');
    assert.equal(chooseType(['image/png', 'image/jpeg', ...TEXT]), 'image/png');
    // Spreadsheets offer bitmap renderings of copied cells; keep the text.
    assert.equal(chooseType([...TEXT, 'image/bmp']), TEXT[0]);
    assert.equal(chooseType(['image/jpeg'], []), null);
    assert.equal(chooseType(['image/tiff', 'text/uri-list']), null);
});

// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {History, decodeHistory, encodeHistory} from '../history.js';
import {Persistence} from '../persistence.js';

function deferred() {
    let resolve;
    const promise = new Promise(yes => { resolve = yes; });
    return {promise, resolve};
}

function fixture(saved = null, ready = undefined) {
    const history = new History();
    const backend = {
        contents: saved,
        calls: [],
        gate: null,
        readGate: null,
        cancelledReads: 0,
        destroyed: false,
        async read() {
            const contents = this.contents;
            await this.readGate?.promise;
            return contents;
        },
        async write(text) {
            this.calls.push('write');
            await this.gate?.promise;
            this.contents = text;
        },
        async remove() {
            this.calls.push('remove');
            await this.gate?.promise;
            this.contents = null;
        },
        cancelRead() { this.cancelledReads++; },
        destroy() { this.destroyed = true; },
    };
    let errors = 0;
    const storage = new Persistence(history, backend, () => errors++, ready);
    return {history, backend, storage, errors: () => errors};
}

test('memory-only mode never writes history and removes an existing saved file', async () => {
    const f = fixture(encodeHistory([{text: 'saved', pinned: false}]));
    f.history.add('memory only');
    await f.storage.setEnabled(false);
    f.history.add('more memory');
    await f.storage.flush();
    assert.equal(f.backend.contents, null);
    assert.deepEqual(f.backend.calls, ['remove']);
    await f.storage.close();
});

test('opt-in persists and restores entries, including pins', async () => {
    const f = fixture(encodeHistory([{text: 'saved', pinned: true}]));
    await f.storage.setEnabled(true);
    f.history.add('current');
    await f.storage.flush();
    assert.deepEqual(decodeHistory(f.backend.contents), f.history.snapshot());
    assert.equal(f.history.entries()[0].pinned, true);
    await f.storage.close();
});

test('clearing while a save is in flight cannot resurrect old text', async () => {
    const f = fixture();
    await f.storage.setEnabled(true);
    await f.storage.flush();
    f.backend.gate = deferred();
    f.history.add('in flight');
    f.storage.discardLoad();
    f.history.clear();
    f.backend.gate.resolve();
    await f.storage.flush();
    assert.equal(f.backend.contents, null);
    await f.storage.close();
});

test('turning persistence off is ordered after older pending writes', async () => {
    const f = fixture();
    await f.storage.setEnabled(true);
    await f.storage.flush();
    f.backend.gate = deferred();
    f.history.add('in flight');
    const off = f.storage.setEnabled(false);
    f.backend.gate.resolve();
    await off;
    f.history.add('not saved');
    await f.storage.flush();
    assert.equal(f.backend.contents, null);
    await f.storage.close();
});

test('clear/delete invalidates an older snapshot still loading', async () => {
    const f = fixture(encodeHistory([{text: 'old saved content', pinned: true}]));
    f.backend.readGate = deferred();
    const load = f.storage.setEnabled(true);
    await Promise.resolve();
    await Promise.resolve();
    f.storage.discardLoad();
    f.history.clear();
    f.backend.readGate.resolve();
    await load;
    await f.storage.flush();
    assert.equal(f.history.size, 0);
    assert.equal(f.backend.contents, null);
    await f.storage.close();
});

test('copies made during loading are merged ahead of older saved entries', async () => {
    const f = fixture(encodeHistory([{text: 'old', pinned: false}]));
    f.backend.readGate = deferred();
    const load = f.storage.setEnabled(true);
    f.history.add('new');
    f.backend.readGate.resolve();
    await load;
    assert.deepEqual(f.history.snapshot().map(entry => entry.text), ['new', 'old']);
    await f.storage.close();
});

test('a clear before storage initialization can suppress loading entirely', async () => {
    const f = fixture(encodeHistory([{text: 'must stay deleted', pinned: true}]));
    f.history.clear();
    await f.storage.setEnabled(true, {load: false});
    assert.equal(f.history.size, 0);
    assert.equal(f.backend.contents, null);
    await f.storage.close();
});

test('startup clear survives teardown while a previous cycle is still draining', async () => {
    const barrier = deferred();
    const f = fixture(encodeHistory([{text: 'must stay cleared', pinned: true}]), barrier.promise);
    const load = f.storage.setEnabled(true);
    f.storage.discardLoad();
    f.history.clear();
    const closed = f.storage.close();
    f.history.destroy();
    await Promise.resolve();
    assert.deepEqual(f.backend.calls, []);
    assert.equal(f.backend.destroyed, false);
    barrier.resolve();
    await Promise.all([load, closed]);
    assert.equal(f.backend.contents, null);
    assert.equal(f.backend.destroyed, true);
});

test('even an idle close preserves the previous-cycle barrier', async () => {
    const barrier = deferred();
    const f = fixture(null, barrier.promise);
    let settled = false;
    const closed = f.storage.close().then(() => { settled = true; });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(settled, false);
    barrier.resolve();
    await closed;
    assert.equal(settled, true);
});

test('close detaches immediately but drains the latest deletion before backend teardown', async () => {
    const f = fixture();
    await f.storage.setEnabled(true);
    await f.storage.flush();
    f.backend.gate = deferred();
    f.history.add('one');
    f.history.clear();
    const closed = f.storage.close();
    f.history.destroy();
    assert.equal(f.backend.destroyed, false);
    f.backend.gate.resolve();
    await closed;
    assert.equal(f.backend.contents, null);
    assert.equal(f.backend.destroyed, true);
});

test('malformed storage is contained without exposing contents in errors', async () => {
    const f = fixture('synthetic malformed JSON');
    await f.storage.setEnabled(true);
    assert.equal(f.errors(), 1);
    assert.equal(f.history.size, 0);
    await f.storage.close();
});

test('a failed write reports a generic failure and later changes can retry', async () => {
    const f = fixture();
    await f.storage.setEnabled(true);
    await f.storage.flush();
    const original = f.backend.write;
    f.backend.write = async () => { throw new Error('synthetic failure'); };
    f.history.add('one');
    await f.storage.flush();
    assert.equal(f.errors(), 1);
    f.backend.write = original;
    f.history.add('two');
    await f.storage.flush();
    assert.deepEqual(decodeHistory(f.backend.contents), f.history.snapshot());
    await f.storage.close();
});

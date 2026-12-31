// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {History, MAX_TOTAL_BYTES, captureRelation, decodeHistory, encodeHistory, preview, textSize} from '../history.js';

const plain = entries => entries.map(({copied, ...rest}) => rest);

test('preserves exact text, deduplicates, and moves a copied entry to the front', () => {
    const history = new History();
    const text = '  café\nසිංහල\t👩🏽‍💻  ';
    history.add(text);
    const id = history.entries()[0].id;
    history.add('different');
    history.add(text);
    assert.equal(history.size, 2);
    assert.equal(history.entries()[0].text, text);
    assert.equal(history.entries()[0].id, id);
    assert.ok(history.add(' '));
});

test('counts UTF-8 bytes, rejects invalid/empty text, and honors inclusive boundaries', () => {
    const history = new History({maxEntryBytes: 1024});
    assert.equal(textSize('🙂'), 4);
    for (const text of ['', null, undefined, 'bad\0text', '\ud800', 'x'.repeat(1025)])
        assert.equal(history.add(text), false);
    assert.equal(history.add('🙂'.repeat(256)), true);
    assert.equal(history.entries()[0].bytes, 1024);
    assert.equal(history.add('🙂'.repeat(257)), false);
});

test('pins survive deduplication and protect against automatic eviction', () => {
    const history = new History({limit: 2});
    history.add('pinned');
    const pin = history.entries()[0].id;
    history.togglePin(pin);
    history.add('old');
    history.add('new');
    assert.deepEqual(history.entries().map(entry => entry.text), ['pinned', 'new']);
    history.add('pinned');
    assert.equal(history.get(pin).pinned, true);
    history.togglePin(history.entries()[1].id);
    assert.equal(history.add('no capacity'), false);
    assert.equal(history.size, 2);
});

test('pin groups are independently ordered by recency; search is read-only', () => {
    const history = new History();
    for (const text of ['Alpha', 'Beta', 'ALPHABET', 'Gamma'])
        history.add(text);
    const alpha = history.entries().find(entry => entry.text === 'Alpha');
    history.togglePin(alpha.id);
    const snapshot = history.snapshot();
    assert.deepEqual(history.entries('alpha').map(entry => entry.text), ['Alpha', 'ALPHABET']);
    assert.deepEqual(history.snapshot(), snapshot);
    const entry = history.entries()[0];
    entry.text = 'outside mutation';
    assert.equal(history.get(alpha.id).text, 'Alpha');
});

test('explicit limit reductions trim unpinned entries first, then oldest pins', () => {
    const history = new History();
    for (const text of ['old pin', 'new pin', 'unpin']) {
        history.add(text);
        if (text !== 'unpin')
            history.togglePin(history.entries().find(entry => entry.text === text).id);
    }
    history.configure(1, 1024);
    assert.deepEqual(plain(history.snapshot()), [{text: 'new pin', pinned: true}]);
    history.add('z'.repeat(1500));
    assert.equal(history.size, 1);
});

test('reducing per-entry size removes oversized pins as well', () => {
    const history = new History({maxEntryBytes: 2048});
    history.add('z'.repeat(1500));
    history.togglePin(history.entries()[0].id);
    history.add('small');
    history.configure(50, 1024);
    assert.deepEqual(plain(history.snapshot()), [{text: 'small', pinned: false}]);
});

test('total history is bounded; a rejected addition does not partially evict', () => {
    const history = new History({maxEntryBytes: 1024 * 1024});
    for (const character of ['a', 'b', 'c', 'd']) {
        const text = character.repeat(1024 * 1024);
        history.add(text);
        history.togglePin(history.entries().find(entry => entry.text === text).id);
    }
    assert.equal(history.bytes, MAX_TOTAL_BYTES);
    assert.equal(history.add('extra'), false);
    assert.equal(history.bytes, MAX_TOTAL_BYTES);
    history.togglePin(history.entries()[0].id);
    assert.equal(history.add('extra'), true);
    assert.ok(history.bytes < MAX_TOTAL_BYTES);
});

test('delete and clear remove pins; IDs are not reused after clear', () => {
    const history = new History();
    history.add('one');
    const id = history.entries()[0].id;
    history.togglePin(id);
    history.remove(id);
    assert.equal(history.get(id), null);
    history.add('two');
    history.clear();
    history.add('three');
    assert.ok(history.entries()[0].id > id);
});

test('loading merges older history without replacing current copies or pins', () => {
    const history = new History({limit: 3});
    history.add('current');
    history.merge([{text: 'current', pinned: true}, {text: 'saved', pinned: true},
        {text: 'old', pinned: false}, {text: 'too old', pinned: false}]);
    assert.equal(history.size, 3);
    assert.deepEqual(plain(history.snapshot()), [{text: 'current', pinned: false},
        {text: 'saved', pinned: true}, {text: 'old', pinned: false}]);
});

test('storage validates versions, sizes, fields, and encodes text as inert data', () => {
    const entries = [{text: '<script>synthetic</script>\n🙂', pinned: true}];
    assert.deepEqual(decodeHistory(encodeHistory(entries)), entries);
    for (const document of ['bad json', '{}', '{"version":3,"entries":[]}',
        '{"version":1,"entries":[{"text":"x"}]}',
        '{"version":1,"entries":[{"text":"","pinned":false}]}',
        JSON.stringify({version: 1, entries: Array(501).fill(entries[0])}),
        JSON.stringify({version: 1, entries: [{text: 'a'.repeat(1048577), pinned: false}]})])
        assert.throws(() => decodeHistory(document));
});

test('previews shorten without corrupting emoji or altering stored text', () => {
    assert.equal(preview('🙂🙂🙂', 2), '🙂🙂…');
    assert.equal(preview('a\nb\tc'), 'a ↵ b ⇥ c');
    assert.equal(preview('<b>plain</b>'), '<b>plain</b>');
});

test('destroy drops history and listeners', () => {
    const history = new History();
    let calls = 0;
    history.subscribe(() => calls++);
    history.add('one');
    history.destroy();
    assert.equal(history.size, 0);
    history.add('two');
    assert.equal(calls, 1);
});

test('entries record copy times; expiry removes old unpinned entries only', () => {
    const history = new History();
    history.add('old', 1000);
    history.add('pinned old', 1000);
    history.togglePin(history.entries().find(entry => entry.text === 'pinned old').id);
    history.add('recent', 9000);
    assert.equal(history.expire(10000, 0), 0, 'Zero disables expiry');
    assert.equal(history.expire(10000, 5000), 1);
    assert.deepEqual(history.entries().map(entry => entry.text), ['pinned old', 'recent']);
    history.add('recent', 20000); // Copying again refreshes the age.
    assert.equal(history.expire(24000, 5000), 0);
    assert.equal(history.entries().find(entry => entry.text === 'recent').copied, 20000);
    history.add('another', 24000);
    history.clearUnpinned();
    assert.deepEqual(history.entries().map(entry => entry.text), ['pinned old']);
});

test('copy times are saved, validated, and default to load time for older saves', () => {
    const history = new History();
    history.add('kept', 5000);
    const saved = decodeHistory(encodeHistory(history.snapshot()));
    assert.equal(saved[0].copied, 5000);
    const restored = new History();
    restored.merge([...saved, {text: 'no time', pinned: false}, {text: 'future', pinned: false, copied: 10 ** 15}], 8000);
    const byText = Object.fromEntries(restored.entries().map(entry => [entry.text, entry.copied]));
    assert.deepEqual(byText, {kept: 5000, 'no time': 8000, future: 8000});
    assert.throws(() => decodeHistory(JSON.stringify({version: 2, entries: [{text: 'x', pinned: false, copied: -1}]})));
    assert.throws(() => decodeHistory(JSON.stringify({version: 2, entries: [{text: 'x', pinned: false, copied: 'soon'}]})));
});

test('copying the newest entry again notifies so the new time is saved', () => {
    const history = new History();
    history.add('same', 1000);
    let saved = null;
    history.subscribe(() => {
        saved = history.snapshot();
    });
    history.add('same', 9000);
    assert.equal(saved?.[0].copied, 9000);
    assert.equal(history.size, 1);
});

test('capture times are described relative to now', () => {
    const now = Date.UTC(2026, 10, 13, 18, 30);
    assert.equal(captureRelation(now - 30 * 1000, now, '2026-11-13', '2026-11-13', '2026-11-12'), 'now');
    assert.equal(captureRelation(now - 3600e3, now, '2026-11-13', '2026-11-13', '2026-11-12'), 'today');
    assert.equal(captureRelation(now - 20 * 3600e3, now, '2026-11-12', '2026-11-13', '2026-11-12'), 'yesterday');
    assert.equal(captureRelation(now - 9 * 86400e3, now, '2026-11-04', '2026-11-13', '2026-11-12'), 'year');
    assert.equal(captureRelation(now - 400 * 86400e3, now, '2025-10-09', '2026-11-13', '2026-11-12'), 'older');
    // A clock moved backwards does not produce "Just now" for a future time.
    assert.equal(captureRelation(now + 30 * 1000, now, '2026-11-13', '2026-11-13', '2026-11-12'), 'today');
    // New Year's Day: yesterday is in the previous year.
    assert.equal(captureRelation(0, 1e12, '2025-12-31', '2026-01-01', '2025-12-31'), 'yesterday');
});

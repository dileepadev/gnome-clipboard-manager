// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {cleanSnippetName, decodeSnippets, encodeSnippets, filterSnippets, MAX_SNIPPET_BYTES,
    MAX_SNIPPETS} from '../snippets.js';

const snippets = [{name: 'Home address', text: '1 Synthetic Road\nSample City'},
    {name: 'Signature', text: 'Best regards,\nA. Tester'}];

test('snippets round-trip and are strictly validated', () => {
    assert.deepEqual(decodeSnippets(encodeSnippets(snippets)), snippets);
    assert.equal(cleanSnippetName('  Line\nbreak\tname  '), 'Line break name');
    assert.equal(cleanSnippetName(''), null);
    assert.equal(cleanSnippetName('x'.repeat(81)), null);
    assert.throws(() => encodeSnippets([{name: '', text: 'x'}]));
    assert.throws(() => encodeSnippets([{name: 'Empty', text: ''}]));
    assert.throws(() => encodeSnippets([{name: 'Nul', text: 'a\0b'}]));
    assert.throws(() => encodeSnippets([{name: 'Big', text: 'x'.repeat(MAX_SNIPPET_BYTES + 1)}]));
    assert.throws(() => encodeSnippets(Array.from({length: MAX_SNIPPETS + 1}, () => snippets[0])));
    for (const document of ['{}', '{"version":2,"snippets":[]}', '{"version":1,"snippets":[{"name":" padded ","text":"x"}]}',
        '{"version":1,"snippets":[{"name":"ok","text":5}]}', 'not json'])
        assert.throws(() => decodeSnippets(document), document);
});

test('snippets filter by name or text, case-insensitively', () => {
    assert.deepEqual(filterSnippets(snippets, 'SAMPLE').map(snippet => snippet.name), ['Home address']);
    assert.deepEqual(filterSnippets(snippets, 'sign').map(snippet => snippet.name), ['Signature']);
    assert.equal(filterSnippets(snippets, '').length, 2);
    assert.equal(filterSnippets(snippets, 'nothing').length, 0);
});

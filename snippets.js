// SPDX-License-Identifier: MIT
// Pure snippet model: named, reusable texts managed in the preferences window.

export const MAX_SNIPPETS = 100;
export const MAX_SNIPPET_NAME = 80;
export const MAX_SNIPPET_BYTES = 64 * 1024;

const encoder = new TextEncoder();

/** A trimmed, single-line name without control characters, or null. */
export function cleanSnippetName(name) {
    if (typeof name !== 'string')
        return null;
    const text = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return text && text.length <= MAX_SNIPPET_NAME ? text : null;
}

export function validSnippetText(text) {
    return typeof text === 'string' && text.length > 0 && !text.includes('\0') &&
        encoder.encode(text).length <= MAX_SNIPPET_BYTES;
}

export function encodeSnippets(snippets) {
    if (!Array.isArray(snippets) || snippets.length > MAX_SNIPPETS)
        throw new Error('Too many snippets');
    return JSON.stringify({version: 1, snippets: snippets.map(({name, text}) => {
        const clean = cleanSnippetName(name);
        if (!clean || !validSnippetText(text))
            throw new Error('Invalid snippet');
        return {name: clean, text};
    })});
}

/** Strictly validate a saved snippet document; throws on anything unexpected. */
export function decodeSnippets(contents) {
    const document = JSON.parse(contents);
    if (!document || document.version !== 1 || !Array.isArray(document.snippets) ||
        document.snippets.length > MAX_SNIPPETS)
        throw new Error('Invalid snippet document');
    return document.snippets.map(item => {
        if (!item || cleanSnippetName(item.name) !== item.name || !validSnippetText(item.text))
            throw new Error('Invalid snippet');
        return {name: item.name, text: item.text};
    });
}

/** Snippets whose name or text contains the query (case-insensitive). */
export function filterSnippets(snippets, query = '') {
    const needle = query.toLocaleLowerCase();
    return needle ? snippets.filter(snippet => snippet.name.toLocaleLowerCase().includes(needle) ||
        snippet.text.toLocaleLowerCase().includes(needle)) : snippets;
}

// SPDX-License-Identifier: MIT

import {imageInfo, isImage, MAX_HISTORY_BYTES} from './image.js';

export const MAX_ENTRIES = 500;
export const MAX_ENTRY_BYTES = 1024 * 1024;
export const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
export const MAX_STORAGE_BYTES = 64 * 1024 * 1024;

const encoder = new TextEncoder();

export function textSize(text) {
    if (typeof text !== 'string' || !text.length || text.includes('\0'))
        return 0;
    for (const character of text) {
        const point = character.codePointAt(0);
        if (point >= 0xd800 && point <= 0xdfff)
            return 0;
    }
    return encoder.encode(text).length;
}

export function preview(text, length = 100) {
    const prefix = Array.from(text.slice(0, length * 2));
    const shortened = prefix.slice(0, length).join('');
    const visible = shortened.replace(/\r\n|\r|\n/g, ' ↵ ')
        .replace(/\t/g, ' ⇥ ')
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '�');
    return visible + (shortened.length < text.length ? '…' : '');
}

/** UI-independent history. Entries remain in recency order, pins group on read. */
export class History {
    constructor({limit = 50, maxEntryBytes = 65536} = {}) {
        this._entries = [];
        this._listeners = new Set();
        this._nextId = 1;
        this.configure(limit, maxEntryBytes);
    }

    subscribe(callback) {
        this._listeners.add(callback);
        return () => this._listeners.delete(callback);
    }

    _changed() {
        for (const callback of this._listeners)
            callback();
    }

    get size() {
        return this._entries.length;
    }

    get bytes() {
        return this._entries.reduce((total, entry) => total + entry.bytes, 0);
    }

    get(id) {
        const entry = this._entries.find(item => item.id === id);
        return entry ? {...entry} : null;
    }

    entries(query = '') {
        const needle = query.toLocaleLowerCase();
        const matching = this._entries.filter(entry => !needle || (isImage(entry)
            ? `image picture photo screenshot png ${entry.width} × ${entry.height}`
            : entry.text).toLocaleLowerCase().includes(needle));
        return [...matching.filter(entry => entry.pinned),
            ...matching.filter(entry => !entry.pinned)].map(entry => ({...entry}));
    }

    configure(limit, maxEntryBytes) {
        this.limit = Math.max(1, Math.min(MAX_ENTRIES, Math.trunc(limit) || 50));
        this.maxEntryBytes = Math.max(1024,
            Math.min(MAX_ENTRY_BYTES, Math.trunc(maxEntryBytes) || 65536));
        const before = this._entries.length;
        this._entries = this._entries.filter(entry => isImage(entry) || entry.bytes <= this.maxEntryBytes);
        // Explicit preference reductions may remove even pinned entries.
        while (this.size > this.limit || !this._fits(this._entries)) {
            let index = this._entries.findLastIndex(entry => !entry.pinned);
            if (index < 0)
                index = this.size - 1;
            this._entries.splice(index, 1);
        }
        if (before !== this.size)
            this._changed();
    }

    _fits(entries) {
        const total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
        const text = entries.reduce((sum, entry) => sum + (isImage(entry) ? 0 : entry.bytes), 0);
        return total <= MAX_HISTORY_BYTES && text <= MAX_TOTAL_BYTES;
    }

    _content(value) {
        if (isImage(value)) {
            const info = imageInfo(value.data);
            return info ? {type: 'image', mimeType: 'image/png', data: value.data,
                text: '', ...info} : null;
        }
        if (typeof value !== 'string' || value.length > this.maxEntryBytes)
            return null;
        const bytes = textSize(value);
        return bytes && bytes <= this.maxEntryBytes ? {text: value, bytes} : null;
    }

    add(value, now = Date.now()) {
        const content = this._content(value);
        if (!content)
            return false;
        const existing = this._entries.findIndex(entry => isImage(content)
            ? isImage(entry) && entry.data === content.data
            : !isImage(entry) && entry.text === content.text);
        if (existing >= 0) {
            // Copying again refreshes the entry's age for automatic expiry.
            this._entries[existing].copied = now;
            // The new time is a change to save, even for the newest entry.
            this._entries.unshift(...this._entries.splice(existing, 1));
        } else {
            // Determine all evictions first; a full pinned history stays intact.
            const keep = [...this._entries];
            while (keep.length >= this.limit || !this._fits([content, ...keep])) {
                const index = keep.findLastIndex(entry => !entry.pinned);
                if (index < 0)
                    return false;
                keep.splice(index, 1);
            }
            this._entries = [{id: this._nextId++, ...content, pinned: false, copied: now}, ...keep];
        }
        this._changed();
        return true;
    }

    togglePin(id) {
        const entry = this._entries.find(item => item.id === id);
        if (!entry)
            return;
        entry.pinned = !entry.pinned;
        this._changed();
    }

    remove(id) {
        const index = this._entries.findIndex(entry => entry.id === id);
        if (index < 0)
            return;
        this._entries.splice(index, 1);
        this._changed();
    }

    clear() {
        this._entries = [];
        this._changed();
    }

    /** Remove unpinned entries copied before `now - maxAge` (milliseconds). */
    expire(now, maxAge) {
        if (!(maxAge > 0))
            return 0;
        const before = this._entries.length;
        this._entries = this._entries.filter(entry => entry.pinned || entry.copied >= now - maxAge);
        const removed = before - this._entries.length;
        if (removed)
            this._changed();
        return removed;
    }

    /** Remove every unpinned entry (for example when the screen locks). */
    clearUnpinned() {
        const before = this._entries.length;
        this._entries = this._entries.filter(entry => entry.pinned);
        if (before !== this._entries.length)
            this._changed();
    }

    snapshot() {
        return this._entries.map(entry => isImage(entry)
            ? {type: 'image', mimeType: 'image/png', data: entry.data,
                width: entry.width, height: entry.height, pinned: entry.pinned, copied: entry.copied}
            : {text: entry.text, pinned: entry.pinned, copied: entry.copied});
    }

    /** Append saved entries without replacing changes made during async loading. */
    merge(saved, now = Date.now()) {
        const key = entry => isImage(entry) ? `image:${entry.data}` : `text:${entry.text}`;
        const known = new Set(this._entries.map(key));
        let changed = false;
        for (const item of saved) {
            const content = this._content(isImage(item) ? item : item.text);
            if (!content || known.has(key(content)) || this.size >= this.limit ||
                !this._fits([...this._entries, content]))
                continue;
            // Entries saved before copy times were recorded start their age now.
            const copied = Number.isFinite(item.copied) && item.copied >= 0 && item.copied <= now ? item.copied : now;
            this._entries.push({id: this._nextId++, ...content, pinned: item.pinned, copied});
            known.add(key(content));
            changed = true;
        }
        if (changed)
            this._changed();
    }

    destroy() {
        this._listeners.clear();
        this._entries = [];
    }
}

export function decodeHistory(text) {
    const document = JSON.parse(text);
    if (!document || ![1, 2].includes(document.version) || !Array.isArray(document.entries) ||
        document.entries.length > MAX_ENTRIES)
        throw new Error('Invalid history document');
    let total = 0;
    let textTotal = 0;
    for (const item of document.entries) {
        if (isImage(item) && document.version === 2) {
            const info = imageInfo(item.data);
            if (!info || info.width !== item.width || info.height !== item.height ||
                typeof item.pinned !== 'boolean')
                throw new Error('Invalid history image');
            total += info.bytes;
            continue;
        }
        const bytes = textSize(item?.text);
        if (item?.type || !bytes || bytes > MAX_ENTRY_BYTES || typeof item.pinned !== 'boolean')
            throw new Error('Invalid history entry');
        total += bytes;
        textTotal += bytes;
    }
    if (total > MAX_HISTORY_BYTES || textTotal > MAX_TOTAL_BYTES)
        throw new Error('History exceeds storage limit');
    const copied = item => item.copied === undefined ? {} : {copied: item.copied};
    for (const item of document.entries) {
        if (item.copied !== undefined && !(Number.isFinite(item.copied) && item.copied >= 0))
            throw new Error('Invalid history entry time');
    }
    return document.entries.map(item => isImage(item)
        ? {type: 'image', mimeType: 'image/png', data: item.data,
            width: item.width, height: item.height, pinned: item.pinned, ...copied(item)}
        : {text: item.text, pinned: item.pinned, ...copied(item)});
}

export function encodeHistory(entries) {
    return JSON.stringify({version: 2, entries});
}

/**
 * How to describe when an entry was captured. Dates are local "YYYY-MM-DD"
 * keys; times are milliseconds. Returns 'now' (under a minute ago), 'today',
 * 'yesterday', 'year' (earlier this year), or 'older'.
 */
export function captureRelation(copied, now, copiedDay, today, yesterday) {
    if (now - copied >= 0 && now - copied < 60 * 1000)
        return 'now';
    if (copiedDay === today)
        return 'today';
    if (copiedDay === yesterday)
        return 'yesterday';
    return copiedDay.slice(0, 4) === today.slice(0, 4) ? 'year' : 'older';
}

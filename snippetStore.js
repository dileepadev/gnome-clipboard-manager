// SPDX-License-Identifier: MIT
// Shell side of snippets: read-only. The preferences window is the only writer.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {snippetsBackend} from './sealed.js';
import {decodeSnippets} from './snippets.js';

const RELOAD_DELAY_MS = 300;

export class SnippetStore {
    constructor(onChanged, backend = snippetsBackend()) {
        this._backend = backend;
        this._onChanged = onChanged;
        this.snippets = [];
        this.state = 'loading'; // loading | ready | unavailable
        this._generation = 0;
        this._reloadSource = 0;
        this._monitor = backend.file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitorSignal = this._monitor.connect('changed', () => this._queueReload());
        this.reload();
    }

    _queueReload() {
        if (this._reloadSource)
            GLib.Source.remove(this._reloadSource);
        this._reloadSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DELAY_MS, () => {
            this._reloadSource = 0;
            this.reload();
            return GLib.SOURCE_REMOVE;
        });
    }

    async reload() {
        const generation = ++this._generation;
        try {
            const contents = await this._backend.read();
            if (generation !== this._generation || !this._backend)
                return;
            this.snippets = contents === null ? [] : decodeSnippets(contents);
            this.state = 'ready';
        } catch {
            if (generation !== this._generation || !this._backend)
                return;
            // Locked keyring or unreadable file: show nothing, never log content.
            this.snippets = [];
            this.state = 'unavailable';
        }
        this._onChanged?.();
    }

    destroy() {
        this._generation++;
        if (this._reloadSource)
            GLib.Source.remove(this._reloadSource);
        this._reloadSource = 0;
        this._monitor.disconnect(this._monitorSignal);
        this._monitor.cancel();
        this._backend.destroy();
        this._backend = null;
        this._onChanged = null;
    }
}

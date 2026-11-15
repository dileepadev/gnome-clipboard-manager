// SPDX-License-Identifier: MIT

import {decodeHistory, encodeHistory} from './history.js';

/** Serializes writes/deletions so a late save cannot resurrect cleared history. */
export class Persistence {
    constructor(history, backend, onError = () => {}, ready = undefined) {
        this._history = history;
        this._backend = backend;
        this._onError = onError;
        this._ready = Promise.resolve(ready);
        this._enabled = false;
        this._loading = false;
        this._closed = false;
        this._generation = 0;
        this._desired = undefined;
        this._worker = null;
        this._unsubscribe = history.subscribe(() => this.changed());
    }

    async setEnabled(enabled, {load = true} = {}) {
        if (this._closed)
            return;
        this._enabled = enabled;
        const generation = ++this._generation;
        this._backend.cancelRead();
        this._loading = false;
        if (!enabled) {
            this._schedule(null);
            return this.flush();
        }
        if (!load) {
            this.changed();
            return this.flush();
        }
        this._loading = true;
        // A prior disable/delete must finish before a subsequent load.
        await this.flush();
        await this._ready;
        if (generation !== this._generation || this._closed)
            return;
        try {
            const text = await this._backend.read();
            if (generation !== this._generation || this._closed)
                return;
            if (text !== null)
                this._history.merge(decodeHistory(text));
        } catch {
            if (generation === this._generation && !this._closed)
                this._onError();
        } finally {
            if (generation === this._generation && !this._closed) {
                this._loading = false;
                this.changed();
            }
        }
    }

    /** Destructive actions also invalidate any old snapshot still being loaded. */
    discardLoad() {
        this._generation++;
        this._loading = false;
        this._backend.cancelRead();
    }

    changed() {
        if (!this._enabled || this._loading || this._closed)
            return;
        const snapshot = this._history.snapshot();
        this._schedule(snapshot.length ? encodeHistory(snapshot) : null);
    }

    _schedule(contents) {
        this._desired = contents;
        if (!this._worker) {
            this._worker = this._run().finally(() => {
                this._worker = null;
                // A mutation may arrive in the completion microtask.
                if (this._desired !== undefined)
                    this._schedule(this._desired);
            });
        }
    }

    async _run() {
        await this._ready;
        while (this._desired !== undefined) {
            const contents = this._desired;
            this._desired = undefined;
            try {
                if (contents === null)
                    await this._backend.remove();
                else
                    await this._backend.write(contents);
            } catch {
                if (!this._closed)
                    this._onError();
            }
        }
    }

    async flush() {
        while (this._worker)
            await this._worker;
    }

    /** Synchronous detachment; caller can await draining without keeping UI alive. */
    close() {
        this._closed = true;
        this._generation++;
        this._backend.cancelRead();
        this._unsubscribe();
        this._history = null;
        this._onError = null;
        return this._ready.then(() => this.flush()).finally(() => {
            this._backend.destroy();
            this._backend = null;
        });
    }
}

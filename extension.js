// SPDX-License-Identifier: MIT

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ClipboardWatcher} from './clipboard.js';
import {History} from './history.js';
import {isImage} from './image.js';
import {ClipboardIndicator} from './indicator.js';
import {Persistence} from './persistence.js';
import {SealedBackend} from './sealed.js';
import {SnippetStore} from './snippetStore.js';

const EXPIRY_CHECK_SECONDS = 60;

export default class ClipboardManager extends Extension {
    enable() {
        try {
            this._settings = this.getSettings();
            this._history = new History({
                limit: this._settings.get_int('history-limit'),
                maxEntryBytes: this._settings.get_int('max-entry-bytes'),
            });
            this._watcher = new ClipboardWatcher(this._history);
            this._indicator = new ClipboardIndicator(this._history, {
                copy: entry => {
                    this._watcher.copy(entry);
                    if (!this._settings.get_boolean('paused'))
                        this._history.add(isImage(entry) ? entry : entry.text);
                },
                pause: paused => this._settings.set_boolean('paused', paused),
                remove: id => {
                    this._watcher.invalidate();
                    this._storage?.discardLoad();
                    this._history.remove(id);
                },
                clear: () => {
                    this._watcher.invalidate();
                    this._storage?.discardLoad();
                    this._history.clear();
                },
                copySnippet: snippet => this._watcher.copy(snippet.text),
                snippets: () => this._snippets?.snippets ?? [],
                preferences: () => {
                    try {
                        this.openPreferences();
                    } catch {
                        this._indicator.setMessage(_('Preferences could not be opened.'));
                    }
                },
            });
            Main.panel.addToStatusArea(this.uuid, this._indicator);
            this._settingsSignal = this._settings.connect('changed', (_settings, key) => {
                if (key === 'persist-history')
                    this._storage?.setEnabled(this._settings.get_boolean(key));
                else if (key === 'paused')
                    this._updatePaused();
                else if (key === 'expire-after-hours')
                    this._expire();
                else if (key === 'history-limit' || key === 'max-entry-bytes') {
                    this._watcher.invalidate();
                    this._history.configure(this._settings.get_int('history-limit'),
                        this._settings.get_int('max-entry-bytes'));
                }
            });
            this._updatePaused();
            const binding = Main.wm.addKeybinding('open-menu', this._settings,
                Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL,
                () => this._indicator.open());
            this._binding = binding !== Meta.KeyBindingAction.NONE;
            if (!this._binding && this._settings.get_strv('open-menu').length)
                this._indicator.setMessage(_('Shortcut unavailable. Choose another in Preferences.'));
            this._startStorage();
            this._snippets = new SnippetStore(() => this._indicator?.refreshSnippets());
            this._expirySource = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, EXPIRY_CHECK_SECONDS, () => {
                this._expire();
                return GLib.SOURCE_CONTINUE;
            });
        } catch {
            this.disable();
            // Extension/provider errors may contain clipboard text: keep logs generic.
            throw new Error('Clipboard Manager could not initialize');
        }
    }

    _updatePaused() {
        const paused = this._settings.get_boolean('paused');
        this._watcher.setPaused(paused);
        this._indicator.setPaused(paused);
    }

    _expire() {
        const hours = this._settings.get_int('expire-after-hours');
        if (hours > 0)
            this._history.expire(Date.now(), hours * 3600 * 1000);
    }

    _startStorage() {
        // Register immediately so even a startup clear/delete is queued. The
        // persistence barrier serializes I/O with a previous enable cycle.
        this._storage = new Persistence(this._history, new SealedBackend(), () => {
            this._indicator?.setMessage(_('Saved history could not be accessed. Check that the login keyring is unlocked, storage permissions, and free space.'));
        }, this._storageDrain);
        this._storage.setEnabled(this._settings.get_boolean('persist-history'));
    }

    disable() {
        if (this._settingsSignal)
            this._settings.disconnect(this._settingsSignal);
        this._settingsSignal = 0;
        if (this._binding)
            Main.wm.removeKeybinding('open-menu');
        this._binding = false;
        if (this._expirySource)
            GLib.Source.remove(this._expirySource);
        this._expirySource = 0;
        this._snippets?.destroy();
        this._snippets = null;
        // Extensions are disabled when the screen locks. Clear unpinned entries
        // first so the final encrypted save keeps only pins.
        if (this._history && Main.sessionMode.isLocked && this._settings?.get_boolean('clear-on-lock'))
            this._history.clearUnpinned();
        this._watcher?.destroy();
        this._watcher = null;
        this._indicator?.destroy();
        this._indicator = null;
        if (this._storage) {
            this._storageDrain = this._storage.close();
            this._storage = null;
        }
        this._history?.destroy();
        this._history = null;
        this._settings = null;
    }
}

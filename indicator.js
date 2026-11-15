// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {captureRelation, preview} from './history.js';
import {isImage} from './image.js';
import {loadThumbnail} from './images.js';
import {filterSnippets} from './snippets.js';

const MAX_RENDERED_ROWS = 50;

/**
 * A history/snippet row that never shrinks below its natural height. When the
 * list is taller than its scroll area, the layout would otherwise squeeze rows
 * to their minimum height and clip the second (capture time) line or thumbnails
 * instead of scrolling.
 */
const ClipboardRow = GObject.registerClass(
class ClipboardRow extends PopupMenu.PopupBaseMenuItem {
    vfunc_get_preferred_height(forWidth) {
        const [, natural] = super.vfunc_get_preferred_height(forWidth);
        return [natural, natural];
    }
});

function fill(template, ...values) {
    // One pass, so inserted values are never substituted again.
    let index = 0;
    return template.replace(/%s/g, () => String(values[index++] ?? ''));
}

/**
 * "Just now", "Today at 18:27", "Yesterday at 09:12", "Nov 10 at 14:03",
 * "Nov 10, 2025 at 14:03". `use24Hour` follows the desktop clock format.
 */
function capturedLabel(copied, use24Hour) {
    if (!Number.isFinite(copied))
        return '';
    const then = GLib.DateTime.new_from_unix_local(Math.floor(copied / 1000));
    const now = GLib.DateTime.new_now_local();
    const key = date => date.format('%Y-%m-%d');
    const time = then.format(use24Hour ? '%H:%M' : '%-l:%M %p');
    switch (captureRelation(copied, Date.now(), key(then), key(now), key(now.add_days(-1)))) {
    case 'now':
        return _('Just now');
    case 'today':
        // Translators: %s is a time such as "18:27".
        return fill(_('Today at %s'), time);
    case 'yesterday':
        return fill(_('Yesterday at %s'), time);
    case 'year':
        // Translators: a date such as "Nov 10" and a time.
        return fill(_('%s at %s'), then.format('%b %-d'), time);
    default:
        return fill(_('%s at %s'), then.format('%b %-d, %Y'), time);
    }
}

function actionButton(icon, name, action) {
    const button = new St.Button({
        style_class: 'clipboard-action button',
        child: new St.Icon({icon_name: icon, style_class: 'popup-menu-icon'}),
        accessible_name: name,
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    button.connect('clicked', action);
    return button;
}

function thumbnail(entry) {
    // Own the texture instead of leaving private image data in the global icon cache.
    const actor = new St.Widget({width: 96, height: 64,
        style_class: 'clipboard-thumbnail',
        content_gravity: Clutter.ContentGravity.RESIZE_ASPECT,
        y_align: Clutter.ActorAlign.CENTER});
    const cancellable = new Gio.Cancellable();
    let destroyed = false;
    actor.connect('destroy', () => {
        destroyed = true;
        cancellable.cancel();
        actor.content = null;
    });
    loadThumbnail(entry, cancellable).then(pixbuf => {
        if (destroyed)
            return;
        const content = St.ImageContent.new_with_preferred_size(pixbuf.width, pixbuf.height);
        const args = [pixbuf.read_pixel_bytes(),
            pixbuf.has_alpha ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
            pixbuf.width, pixbuf.height, pixbuf.rowstride];
        // GNOME 51 requires an explicit Cogl context; older versions do not.
        if (content.set_bytes.length === 6)
            args.unshift(global.stage.context.get_backend().get_cogl_context());
        content.set_bytes(...args);
        actor.content = content;
    }).catch(() => {
        // Malformed persisted images show the row's label, without logging data.
    });
    return actor;
}

export const ClipboardIndicator = GObject.registerClass(
class ClipboardIndicator extends PanelMenu.Button {
    _init(history, callbacks) {
        super._init(0.0, _('Clipboard Manager'));
        this.add_style_class_name('clipboard-indicator');
        this._history = history;
        this._callbacks = callbacks;
        this._rows = new Map();
        this._refreshSource = 0;
        this._confirm = null;
        // Same structure as GNOME's own status indicators and AppIndicator icons:
        // inside panel-status-indicators-box, themes drop the extra horizontal
        // padding they give a bare system-status-icon.
        const iconBox = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
        this._icon = new St.Icon({
            icon_name: 'edit-paste-symbolic',
            style_class: 'system-status-icon',
        });
        iconBox.add_child(this._icon);
        this.add_child(iconBox);
        this.menu.box.add_style_class_name('clipboard-menu');

        const heading = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        heading.add_child(new St.Label({
            text: _('Clipboard History'),
            style_class: 'clipboard-heading',
            x_expand: true,
        }));
        this._count = new St.Label({style_class: 'clipboard-count'});
        heading.add_child(this._count);
        this.menu.addMenuItem(heading);

        const searchItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this._search = new St.Entry({
            hint_text: _('Search history…'),
            accessible_name: _('Search clipboard history'),
            primary_icon: new St.Icon({icon_name: 'edit-find-symbolic',
                style_class: 'popup-menu-icon', icon_size: 16}),
            can_focus: true,
            x_expand: true,
        });
        searchItem.add_child(this._search);
        this.menu.addMenuItem(searchItem);
        this._search.clutter_text.connect('text-changed', () => this._render());
        this._search.clutter_text.connect('activate', () => {
            // Enter copies the first visible item: a matching snippet, else history.
            const snippet = this._shownSnippets[0];
            if (snippet) {
                this._copySnippet(snippet);
                return;
            }
            const entry = this._history.entries(this._search.get_text())[0];
            if (entry)
                this._copy(entry.id);
        });
        if (Clutter.KeyController) {
            const keys = new Clutter.KeyController();
            keys.connect('key-press', () => this._searchKey(keys.get_key()[1]));
            this._search.clutter_text.add_action(keys);
        } else {
            this._search.clutter_text.connect('key-press-event',
                (_actor, event) => this._searchKey(event.get_key_symbol()));
        }

        const listItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this._scroll = new St.ScrollView({
            style_class: 'clipboard-scroll',
            overlay_scrollbars: true,
            x_expand: true,
        });
        this._scroll.set_policy(St.PolicyType.NEVER, St.PolicyType.AUTOMATIC);
        this._section = new PopupMenu.PopupMenuSection();
        if (this._scroll.set_child)
            this._scroll.set_child(this._section.actor);
        else
            this._scroll.add_actor(this._section.actor);
        listItem.add_child(this._scroll);
        this.menu.addMenuItem(listItem);

        this._snippetsHeading = new PopupMenu.PopupSeparatorMenuItem(_('Snippets'));
        this._snippetRows = [];
        this._shownSnippets = [];
        this._snippetsKey = null;
        this._section.addMenuItem(this._snippetsHeading);
        this._pinnedHeading = new PopupMenu.PopupSeparatorMenuItem(_('Pinned'));
        this._recentHeading = new PopupMenu.PopupSeparatorMenuItem(_('Recent'));
        this._empty = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._more = new PopupMenu.PopupMenuItem(_('Showing the first 50 results. Refine your search to find more.'),
            {reactive: false, can_focus: false});
        this._more.label.clutter_text.line_wrap = true;
        for (const item of [this._pinnedHeading, this._recentHeading, this._empty, this._more])
            this._section.addMenuItem(item);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._pause = new PopupMenu.PopupSwitchMenuItem(_('Pause capture'), false);
        this._pause.connect('toggled', (_item, paused) => callbacks.pause(paused));
        this.menu.addMenuItem(this._pause);
        this._clear = this.menu.addAction(_('Clear history…'), () => this._confirmClear());
        this.menu.addAction(_('Preferences'), () => callbacks.preferences());
        this._feedback = new PopupMenu.PopupMenuItem('', {reactive: false, can_focus: false});
        this._feedback.label.clutter_text.line_wrap = true;
        this.menu.addMenuItem(this._feedback);
        this._feedback.visible = false;

        this.menu.connect('open-state-changed', (_menu, open) => {
            if (!open)
                return;
            this._search.set_text('');
            this._render();
            this._search.grab_key_focus();
        });
        this._unsubscribe = history.subscribe(() => this._scheduleRefresh());
        this._render();
    }

    _searchKey(symbol) {
        if (symbol === Clutter.KEY_Down) {
            if (this._snippetRows.length) {
                this._snippetRows[0]._copyButton.grab_key_focus();
                return Clutter.EVENT_STOP;
            }
            const entry = this._history.entries(this._search.get_text())[0];
            this._rows.get(entry?.id)?.copy.grab_key_focus();
            return Clutter.EVENT_STOP;
        }
        if (symbol === Clutter.KEY_Escape && this._search.get_text()) {
            this._search.set_text('');
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _scheduleRefresh() {
        this._count.text = `${this._history.size}`;
        this._clear.setSensitive(this._history.size > 0);
        if (!this.menu.isOpen) {
            // Clear/delete can occur while a confirmation dialog has closed the
            // menu. Release removed rows and their private image textures now.
            const retained = new Set(this._history.entries().map(entry => entry.id));
            for (const [id, item] of this._rows) {
                if (!retained.has(id)) {
                    item.row.destroy();
                    this._rows.delete(id);
                }
            }
            return;
        }
        if (this._refreshSource)
            return;
        this._refreshSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._refreshSource = 0;
            this._render();
            return GLib.SOURCE_REMOVE;
        });
    }

    _use24HourClock() {
        try {
            // Owned by the indicator and released in destroy(), per extension review rules.
            this._interfaceSettings ??= new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            return this._interfaceSettings.get_string('clock-format') !== '12h';
        } catch {
            return true;
        }
    }

    _makeRow(entry) {
        const row = new ClipboardRow({
            reactive: false, can_focus: false, style_class: 'clipboard-row',
        });
        const description = isImage(entry)
            ? `${_('Image')} · ${entry.width} × ${entry.height}` : preview(entry.text);
        const label = new St.Label({
            text: description,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        // Second line: when the entry was captured (or last copied again).
        const time = new St.Label({style_class: 'clipboard-time', x_expand: true});
        const text = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        // GNOME 48+ uses `orientation`; GNOME 51 removed `vertical`.
        if ('orientation' in text)
            text.orientation = Clutter.Orientation.VERTICAL;
        else
            text.vertical = true;
        text.add_child(label);
        text.add_child(time);
        let child = text;
        if (isImage(entry)) {
            child = new St.BoxLayout({style_class: 'clipboard-image-copy'});
            child.add_child(thumbnail(entry));
            child.add_child(text);
        }
        const summary = isImage(entry) ? description : preview(entry.text, 160);
        const copy = new St.Button({
            child,
            style_class: 'clipboard-copy button',
            accessible_name: `${_('Copy entry')}: ${summary}`,
            can_focus: true,
            reactive: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        copy.connect('clicked', () => this._copy(entry.id));
        const pin = actionButton('view-pin-symbolic', _('Pin entry'),
            () => this._history.togglePin(entry.id));
        pin.toggle_mode = true;
        const remove = actionButton('edit-delete-symbolic', _('Delete entry'),
            () => this._callbacks.remove(entry.id));
        row.add_child(copy);
        row.add_child(pin);
        row.add_child(remove);
        this._section.addMenuItem(row);
        return {row, copy, pin, time, summary};
    }

    refreshSnippets() {
        if (this.menu.isOpen)
            this._render();
    }

    _snippetRow(snippet) {
        const row = new ClipboardRow({
            reactive: false, can_focus: false, style_class: 'clipboard-row',
        });
        const label = new St.Label({
            text: snippet.name,
            style_class: 'clipboard-snippet-name',
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const copy = new St.Button({
            child: label,
            style_class: 'clipboard-copy button',
            accessible_name: `${_('Copy snippet')}: ${snippet.name}`,
            can_focus: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        copy.connect('clicked', () => this._copySnippet(snippet));
        row.add_child(copy);
        row._copyButton = copy;
        this._section.addMenuItem(row);
        return row;
    }

    _copySnippet(snippet) {
        try {
            this._callbacks.copySnippet(snippet);
            this.menu.close();
        } catch {
            this.setMessage(_('Could not copy this snippet. Try again.'));
        }
    }

    _render() {
        const query = this._search.get_text();
        this._shownSnippets = filterSnippets(this._callbacks.snippets(), query);
        // Rebuild snippet rows only when the shown list changes, so a new
        // clipboard event does not take keyboard focus away from a snippet.
        const key = JSON.stringify(this._shownSnippets);
        if (key !== this._snippetsKey) {
            this._snippetsKey = key;
            const focus = global.stage.get_key_focus();
            if (focus && this._snippetRows.some(row => row.contains(focus)))
                this._search.grab_key_focus();
            for (const row of this._snippetRows)
                row.destroy();
            this._snippetRows = this._shownSnippets.map(snippet => this._snippetRow(snippet));
        }
        this._snippetsHeading.visible = this._snippetRows.length > 0;
        const matches = this._history.entries(this._search.get_text());
        const entries = matches.slice(0, MAX_RENDERED_ROWS);
        const shown = new Set(entries.map(entry => entry.id));
        for (const [id, item] of this._rows) {
            if (shown.has(id))
                continue;
            const focus = global.stage.get_key_focus();
            if (focus && item.row.contains(focus))
                this._search.grab_key_focus();
            item.row.destroy();
            this._rows.delete(id);
        }
        const pinned = [];
        const recent = [];
        for (const entry of entries) {
            let item = this._rows.get(entry.id);
            if (!item) {
                item = this._makeRow(entry);
                this._rows.set(entry.id, item);
            }
            item.pin.accessible_name = entry.pinned ? _('Unpin entry') : _('Pin entry');
            item.pin.child.icon_name = 'view-pin-symbolic';
            item.pin.checked = entry.pinned;
            // Relative labels ("Today", "Yesterday") change over time.
            const captured = capturedLabel(entry.copied, this._use24HourClock());
            if (item.time.text !== captured) {
                item.time.text = captured;
                item.time.visible = Boolean(captured);
                item.copy.accessible_name = captured
                    ? `${_('Copy entry')}: ${item.summary}, ${captured}` : `${_('Copy entry')}: ${item.summary}`;
            }
            (entry.pinned ? pinned : recent).push(item.row);
        }
        this._pinnedHeading.visible = pinned.length > 0;
        this._recentHeading.visible = recent.length > 0;
        this._empty.visible = entries.length === 0 && this._snippetRows.length === 0;
        this._empty.label.text = this._search.get_text()
            ? _('No matching entries') : _('Copy text or take a screenshot to start your history');
        this._more.visible = matches.length > MAX_RENDERED_ROWS;
        const ordered = [this._snippetsHeading, ...this._snippetRows, this._pinnedHeading, ...pinned, this._recentHeading,
            ...recent, this._empty, this._more];
        ordered.forEach((item, index) => this._section.box.set_child_at_index(item, index));
        this._count.text = `${this._history.size}`;
        this._clear.setSensitive(this._history.size > 0);
    }

    _copy(id) {
        const entry = this._history.get(id);
        if (!entry)
            return;
        try {
            this._callbacks.copy(entry);
            this.menu.close();
        } catch {
            this.setMessage(_('Could not copy this entry. Try again.'));
        }
    }

    _confirmClear() {
        if (this._confirm)
            return;
        const dialog = new ModalDialog.ModalDialog();
        this._confirm = dialog;
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: _('Clear clipboard history?'),
            description: _('All entries, including pins and saved history, will be removed. The current system clipboard will stay unchanged.'),
        }));
        dialog.addButton({label: _('Cancel'), key: Clutter.KEY_Escape,
            action: () => dialog.close()});
        dialog.addButton({label: _('Clear history'),
            action: () => {
                this._callbacks.clear();
                dialog.close();
            }});
        dialog.connect('destroy', () => {
            this._confirm = null;
        });
        dialog.open();
    }

    setPaused(paused) {
        this._pause.setToggleState(paused);
        this._icon.icon_name = paused ? 'media-playback-pause-symbolic' : 'edit-paste-symbolic';
        this.accessible_name = paused ? _('Clipboard Manager — paused') : _('Clipboard Manager — recording');
    }

    setMessage(message) {
        this._feedback.label.text = message;
        this._feedback.visible = Boolean(message);
    }

    open() {
        this.menu.open();
    }

    destroy() {
        this._unsubscribe?.();
        if (this._refreshSource)
            GLib.Source.remove(this._refreshSource);
        this._refreshSource = 0;
        this._confirm?.destroy();
        this._rows.clear();
        this._interfaceSettings = null;
        this._history = null;
        this._callbacks = null;
        super.destroy();
    }
});

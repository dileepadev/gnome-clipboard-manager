// SPDX-License-Identifier: MIT
// Snippets preferences page (preferences process only; the only snippet writer).

import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';

import {snippetsBackend} from './sealed.js';
import {cleanSnippetName, decodeSnippets, encodeSnippets, MAX_SNIPPETS, validSnippetText} from './snippets.js';

function firstLine(text) {
    const line = text.split('\n').find(part => part.trim()) ?? '';
    return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

function iconButton(iconName, tooltip, callback) {
    const button = new Gtk.Button({
        icon_name: iconName, tooltip_text: tooltip, valign: Gtk.Align.CENTER, css_classes: ['flat'],
    });
    button.update_property([Gtk.AccessibleProperty.LABEL], [tooltip]);
    button.connect('clicked', callback);
    return button;
}

export function createSnippetsPage(window, _, backend = snippetsBackend()) {
    const page = new Adw.PreferencesPage({title: _('Snippets'), icon_name: 'insert-text-symbolic'});
    const group = new Adw.PreferencesGroup({
        title: _('Snippets'),
        description: _('Named texts, such as addresses or signatures, that you can copy from the top of the clipboard menu. Copying a snippet does not add it to history. Snippets are saved encrypted with their own key in your login keyring, and clearing history does not remove them.'),
    });
    const addButton = iconButton('list-add-symbolic', _('Add snippet'), () => edit(null));
    group.set_header_suffix(addButton);
    page.add(group);

    const manage = new Adw.PreferencesGroup();
    const deleteAll = new Adw.ActionRow({
        title: _('Delete All Snippets'),
        subtitle: _('Deletes the saved snippets file and its encryption key'),
    });
    const deleteAllButton = new Gtk.Button({label: _('Delete…'), valign: Gtk.Align.CENTER,
        css_classes: ['destructive-action']});
    deleteAll.add_suffix(deleteAllButton);
    manage.add(deleteAll);
    page.add(manage);

    let snippets = [];
    let state = 'loading'; // loading | ready | locked | unreadable
    let rows = [];
    let writes = Promise.resolve();

    const toast = title => window.add_toast?.(new Adw.Toast({title}));

    function render() {
        for (const row of rows)
            group.remove(row);
        rows = [];
        addButton.sensitive = state === 'ready' && snippets.length < MAX_SNIPPETS;
        deleteAllButton.sensitive = state === 'unreadable' || (state === 'ready' && snippets.length > 0);
        if (state !== 'ready' || snippets.length === 0) {
            const row = new Adw.ActionRow({
                use_markup: false,
                title: {
                    loading: _('Loading snippets…'),
                    locked: _('Snippets are locked'),
                    unreadable: _('Saved snippets could not be read'),
                    ready: _('No snippets yet'),
                }[state],
                subtitle: {
                    locked: _('Unlock the login keyring, then try again.'),
                    unreadable: _('The file was changed or its key is missing. Delete it to start over.'),
                    ready: _('Use + to add one.'),
                }[state] ?? '',
            });
            if (state === 'locked') {
                const retry = new Gtk.Button({label: _('Try Again'), valign: Gtk.Align.CENTER});
                retry.connect('clicked', () => load());
                row.add_suffix(retry);
            }
            group.add(row);
            rows.push(row);
            return;
        }
        snippets.forEach((snippet, index) => {
            // Plain text: rows interpret titles as Pango markup by default.
            const row = new Adw.ActionRow({title: snippet.name, subtitle: firstLine(snippet.text), use_markup: false});
            row.set_title_lines?.(1);
            row.set_subtitle_lines?.(1);
            const up = iconButton('go-up-symbolic', _('Move up'), () => move(index, -1));
            up.sensitive = index > 0;
            const down = iconButton('go-down-symbolic', _('Move down'), () => move(index, 1));
            down.sensitive = index < snippets.length - 1;
            row.add_suffix(up);
            row.add_suffix(down);
            row.add_suffix(iconButton('document-edit-symbolic', _('Edit snippet'), () => edit(index)));
            row.add_suffix(iconButton('user-trash-symbolic', _('Delete snippet'), () => remove(index)));
            group.add(row);
            rows.push(row);
        });
    }

    async function load() {
        state = 'loading';
        render();
        try {
            const contents = await backend.read();
            snippets = contents === null ? [] : decodeSnippets(contents);
            state = 'ready';
        } catch (error) {
            snippets = [];
            state = /^(Invalid data file|Data file failed authentication|Encryption key unavailable|Invalid encryption key|Invalid snippet|History file|Invalid history file|History key unavailable|Invalid history key)/
                .test(error?.message ?? '') || error instanceof SyntaxError ? 'unreadable' : 'locked';
        }
        render();
    }

    function save() {
        const contents = snippets.length ? encodeSnippets(snippets) : null;
        writes = writes.then(() => contents === null ? backend.remove() : backend.write(contents))
            .catch(() => toast(_('Snippets could not be saved. Check that the login keyring is unlocked.')));
        render();
        return writes;
    }

    function move(index, step) {
        const target = index + step;
        if (target < 0 || target >= snippets.length)
            return;
        [snippets[index], snippets[target]] = [snippets[target], snippets[index]];
        save();
    }

    function remove(index) {
        const dialog = new Adw.AlertDialog({
            heading: _('Delete Snippet?'),
            body: snippets[index].name,
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('delete', _('Delete'));
        dialog.set_response_appearance('delete', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_close_response('cancel');
        dialog.connect('response', (_dialog, response) => {
            if (response === 'delete') {
                snippets.splice(index, 1);
                save();
            }
        });
        dialog.present(window);
    }

    function edit(index) {
        const existing = index === null ? null : snippets[index];
        const dialog = new Adw.AlertDialog({heading: existing ? _('Edit Snippet') : _('New Snippet')});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 12, width_request: 360});
        const name = new Gtk.Entry({placeholder_text: _('Name'), text: existing?.name ?? '', max_length: 80});
        name.update_property([Gtk.AccessibleProperty.LABEL], [_('Snippet name')]);
        const view = new Gtk.TextView({wrap_mode: Gtk.WrapMode.WORD_CHAR, top_margin: 8, bottom_margin: 8,
            left_margin: 8, right_margin: 8, accepts_tab: false});
        view.update_property([Gtk.AccessibleProperty.LABEL], [_('Snippet text')]);
        view.buffer.text = existing?.text ?? '';
        const scroller = new Gtk.ScrolledWindow({child: view, min_content_height: 160, css_classes: ['card']});
        box.append(name);
        box.append(scroller);
        dialog.set_extra_child(box);
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('save', _('Save'));
        dialog.set_response_appearance('save', Adw.ResponseAppearance.SUGGESTED);
        dialog.set_default_response('save');
        dialog.set_close_response('cancel');
        const text = () => view.buffer.get_text(view.buffer.get_start_iter(), view.buffer.get_end_iter(), false);
        const validate = () => dialog.set_response_enabled('save',
            Boolean(cleanSnippetName(name.text)) && validSnippetText(text()));
        name.connect('changed', validate);
        view.buffer.connect('changed', validate);
        validate();
        dialog.connect('response', (_dialog, response) => {
            if (response !== 'save')
                return;
            const snippet = {name: cleanSnippetName(name.text), text: text()};
            if (existing)
                snippets[index] = snippet;
            else
                snippets.push(snippet);
            save();
        });
        dialog.present(window);
        name.grab_focus();
    }

    deleteAllButton.connect('clicked', () => {
        const dialog = new Adw.AlertDialog({
            heading: _('Delete All Snippets?'),
            body: _('All snippets will be permanently deleted.'),
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('delete', _('Delete All'));
        dialog.set_response_appearance('delete', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_close_response('cancel');
        dialog.connect('response', (_dialog, response) => {
            if (response !== 'delete')
                return;
            snippets = [];
            state = 'ready';
            writes = writes.then(() => backend.remove()).catch(() => toast(_('Snippets could not be deleted.')));
            render();
        });
        dialog.present(window);
    });

    window.connect('close-request', () => {
        // Let pending saves finish; the backend is released afterwards.
        writes.finally(() => backend.destroy());
        return false;
    });
    load();
    return page;
}

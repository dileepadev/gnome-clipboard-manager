// SPDX-License-Identifier: MIT

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {createAboutPage} from './about.js';
import {createSnippetsPage} from './snippetsPage.js';

export default class ClipboardPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(620, 720);
        const page = new Adw.PreferencesPage({title: _('Clipboard Manager'),
            icon_name: 'edit-paste-symbolic'});
        window.add(page);

        const history = new Adw.PreferencesGroup({title: _('History'),
            description: _('Text and images. Text is limited to 4 MiB total, images to 16 MiB each, and combined history to 32 MiB. Reducing limits can remove entries, including pins.')});
        page.add(history);
        const count = new Adw.SpinRow({title: _('Maximum entries'),
            subtitle: _('Pinned entries count toward the limit.'),
            adjustment: new Gtk.Adjustment({lower: 1, upper: 500, step_increment: 1,
                page_increment: 10})});
        settings.bind('history-limit', count, 'value', Gio.SettingsBindFlags.DEFAULT);
        history.add(count);
        const size = new Adw.SpinRow({title: _('Maximum text size (bytes)'),
            subtitle: _('Larger text is skipped. Default: 65,536 bytes. Screenshots have a separate 16 MiB limit.'),
            adjustment: new Gtk.Adjustment({lower: 1024, upper: 1048576,
                step_increment: 1024, page_increment: 16384})});
        settings.bind('max-entry-bytes', size, 'value', Gio.SettingsBindFlags.DEFAULT);
        history.add(size);

        const privacy = new Adw.PreferencesGroup({title: _('Privacy'),
            description: _('Clipboard text and screenshots can contain private information. Secret detection is incomplete; pause before copying sensitive content.')});
        page.add(privacy);
        const pause = new Adw.SwitchRow({title: _('Pause capture'),
            subtitle: _('Ignore new copies; existing history remains available.')});
        settings.bind('paused', pause, 'active', Gio.SettingsBindFlags.DEFAULT);
        privacy.add(pause);
        const persist = new Adw.SwitchRow({title: _('Save history on this device'),
            subtitle: _('Off by default. Saved text and images are encrypted with a key kept in your login keyring. Turning this off removes the saved history and its key.')});
        settings.bind('persist-history', persist, 'active', Gio.SettingsBindFlags.DEFAULT);
        privacy.add(persist);
        const expire = new Adw.SpinRow({title: _('Remove entries after (hours)'),
            subtitle: _('Unpinned entries older than this are removed automatically. 0 keeps them.'),
            adjustment: new Gtk.Adjustment({lower: 0, upper: 720, step_increment: 1, page_increment: 24})});
        settings.bind('expire-after-hours', expire, 'value', Gio.SettingsBindFlags.DEFAULT);
        privacy.add(expire);
        const clearOnLock = new Adw.SwitchRow({title: _('Clear unpinned entries when the screen locks'),
            subtitle: _('Also removes them from saved history. Pinned entries are kept.')});
        settings.bind('clear-on-lock', clearOnLock, 'active', Gio.SettingsBindFlags.DEFAULT);
        privacy.add(clearOnLock);
        privacy.add(new Adw.ActionRow({title: _('When the screen locks'),
            subtitle: _('Capture stops. Memory-only history is discarded; saved history can be restored after unlock. The existing clipboard is not imported.')}));

        const shortcuts = new Adw.PreferencesGroup({title: _('Keyboard')});
        page.add(shortcuts);
        const shortcut = new Adw.ActionRow({title: _('Open history'),
            subtitle: _('Choose a shortcut that is not used by another app or extension.')});
        const shortcutButton = new Gtk.Button({valign: Gtk.Align.CENTER});
        shortcut.add_suffix(shortcutButton);
        shortcut.activatable_widget = shortcutButton;
        shortcuts.add(shortcut);
        const updateShortcut = () => {
            const accelerator = settings.get_strv('open-menu')[0];
            const [valid, key, mods] = Gtk.accelerator_parse(accelerator ?? '');
            shortcutButton.label = valid ? Gtk.accelerator_get_label(key, mods) : _('Disabled');
        };
        updateShortcut();
        const signal = settings.connect('changed::open-menu', updateShortcut);
        shortcutButton.connect('clicked', () => this._chooseShortcut(window, settings));
        window.connect('close-request', () => {
            settings.disconnect(signal);
            return false;
        });

        window.add(createSnippetsPage(window, _));
        window.add(createAboutPage({
            metadata: this.metadata,
            iconName: 'edit-paste-symbolic',
            description: _('Search, pin, and reuse clipboard text and images from the top bar, with snippets, automatic expiry, and optional encrypted history.'),
            privacy: _('Memory-only by default. Saved history and snippets stay on this computer, encrypted with keys in your login keyring. Nothing is sent over the network.'),
            developer: 'Dileepa Bandara',
            _,
        }));
    }

    _chooseShortcut(window, settings) {
        const dialog = new Adw.MessageDialog({
            transient_for: window,
            destroy_with_parent: true,
            modal: true,
            heading: _('Set history shortcut'),
            body: _('Press a key combination with Ctrl, Alt, or Super. Escape cancels.'),
        });
        dialog.add_response('cancel', _('Cancel'));
        dialog.add_response('disable', _('Disable shortcut'));
        dialog.set_close_response('cancel');
        dialog.connect('response', (_dialog, response) => {
            if (response === 'disable')
                settings.set_strv('open-menu', []);
        });
        const controller = new Gtk.EventControllerKey();
        controller.connect('key-pressed', (_controller, key, _code, state) => {
            if (key === Gdk.KEY_Escape)
                return false;
            const required = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK |
                Gdk.ModifierType.SUPER_MASK;
            const mods = state & (required | Gdk.ModifierType.SHIFT_MASK);
            if (!(mods & required) || !Gtk.accelerator_valid(key, mods))
                return true;
            settings.set_strv('open-menu', [Gtk.accelerator_name(key, mods)]);
            dialog.close();
            return true;
        });
        dialog.add_controller(controller);
        dialog.present();
        return dialog;
    }
}

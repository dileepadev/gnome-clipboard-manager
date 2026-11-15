// SPDX-License-Identifier: MIT
// Run only against the private Wayland/DBus session created by runtime-test.py.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';
import {BLUE_PNG, RED_PNG} from './fixtures.js';

Gio.resources_register(Gio.Resource.load('/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource'));
print('Preferences test: loading the extensions service');
const {extensionManager} = await import('resource:///org/gnome/Shell/Extensions/js/extensionsService.js');
print('Preferences test: service loaded');
const [installation, readyFile] = ARGV;
if (!installation?.startsWith('/tmp/clipboard-shell-test-') || !readyFile?.startsWith('/tmp/clipboard-shell-test-'))
    throw new Error('Preferences smoke test requires a private runtime-test directory');
if (!GLib.getenv('DBUS_SESSION_BUS_ADDRESS')?.startsWith('unix:path=/tmp/clipboard-shell-test-') ||
    !GLib.getenv('XDG_RUNTIME_DIR')?.startsWith('/tmp/clipboard-shell-test-') ||
    GLib.getenv('WAYLAND_DISPLAY') !== 'clipboard-test')
    throw new Error('Preferences smoke test refuses to use a desktop session');
const {default: Preferences} = await import(`${Gio.File.new_for_path(installation).get_uri()}/prefs.js`);
print('Preferences test: module imported');

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function widgets(root) {
    const result = [root];
    for (let child = root.get_first_child(); child; child = child.get_next_sibling())
        result.push(...widgets(child));
    return result;
}

function delay(milliseconds) {
    return new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

function evaluate(code) {
    const [success, result] = Gio.DBus.session.call_sync('org.gnome.Shell', '/org/gnome/Shell',
        'org.gnome.Shell', 'Eval', new GLib.Variant('(s)', [code]), null,
        Gio.DBusCallFlags.NONE, 10000, null).deepUnpack();
    assert(success, 'Private Shell evaluation failed');
    return result ? JSON.parse(result) : null;
}

async function verifyClipboard() {
    const clipboard = Gdk.Display.get_default().get_clipboard();
    clipboard.set_content(Gdk.ContentProvider.new_for_bytes('text/plain;charset=utf-8',
        new GLib.Bytes(new TextEncoder().encode('Synthetic GTK Wayland copy — 🙂'))));
    await delay(150);
    assert(evaluate("Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._history.entries().some(entry => entry.text === 'Synthetic GTK Wayland copy — 🙂')"),
        'Native GTK Wayland copy was not captured');
    const expected = evaluate("(() => {const extension = Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj; const entry = extension._history.entries().find(item => item.pinned); extension._indicator._copy(entry.id); return entry.text;})()");
    // Let the client receive wl_data_device.selection before asking GDK to read;
    // otherwise it may satisfy the request from its previous local provider.
    await delay(150);
    const received = await new Promise((resolve, reject) => {
        clipboard.read_text_async(null, (source, result) => {
            try {
                resolve(source.read_text_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
    assert(received === expected, 'Native GTK client could not read a history copy-back');
    print('PASS: native GTK Wayland copy and cross-process history copy-back.');
}

async function verifyImageClipboard() {
    const clipboard = Gdk.Display.get_default().get_clipboard();
    clipboard.set_content(Gdk.ContentProvider.new_for_bytes('image/png',
        new GLib.Bytes(GLib.base64_decode(BLUE_PNG))));
    await delay(400);
    const imageId = evaluate("Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._history.entries().find(entry => entry.type === 'image')?.id");
    assert(imageId, 'Native Wayland PNG screenshot was not captured');
    evaluate(`(() => {const extension = Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj; extension._history.togglePin(${imageId}); extension._indicator.open();})()`);
    await delay(300);
    assert(evaluate(`Boolean(Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._indicator._rows.get(${imageId}).copy.child.get_first_child().content)`),
        'Image thumbnail did not render');
    evaluate(`Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._indicator._copy(${imageId})`);
    await delay(150);
    const [stream, mimeType] = await new Promise((resolve, reject) => {
        clipboard.read_async(['image/png'], GLib.PRIORITY_DEFAULT, null, (source, result) => {
            try {
                resolve(source.read_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
    const bytes = await new Promise((resolve, reject) => {
        stream.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, null, (source, result) => {
            try {
                resolve(source.read_bytes_finish(result).get_data());
            } catch (error) {
                reject(error);
            }
        });
    });
    stream.close(null);
    assert(mimeType === 'image/png' && GLib.base64_encode(bytes) === BLUE_PNG,
        'PNG screenshot copy-back changed its bytes or MIME type');
    const count = evaluate("Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._history.size");
    evaluate("Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._settings.set_boolean('paused', true)");
    clipboard.set_content(Gdk.ContentProvider.new_for_bytes('image/png',
        new GLib.Bytes(GLib.base64_decode(RED_PNG))));
    await delay(150);
    assert(evaluate("Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._history.size") === count,
        'Paused screenshot was captured');
    evaluate("Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._settings.set_boolean('paused', false)");
    evaluate(`Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._indicator._copy(${imageId})`);
    await delay(100);
    // Verify deleting a hidden row releases its thumbnail rather than caching it
    // until the next menu open. Restore the synthetic image for visual capture.
    evaluate(`(() => {const extension = Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj; extension._indicator.menu.close(); extension._indicator._callbacks.remove(${imageId});})()`);
    assert(evaluate(`!Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj._indicator._rows.has(${imageId})`),
        'Deleted hidden image retained its UI texture');
    evaluate(`(() => {const extension = Main.extensionManager.lookup('clipboard-manager@dileepa.dev').stateObj; extension._history.add({type: 'image', mimeType: 'image/png', data: '${BLUE_PNG}'}); const entry = extension._history.entries().find(item => item.type === 'image'); extension._history.togglePin(entry.id);})()`);
    print('PASS: native Wayland PNG capture, thumbnail, exact binary paste-back, pinning, and image pause controls.');
}

async function run() {
    Adw.init();
    print('Preferences test: GTK initialized');
    const serialized = Gio.DBus.session.call_sync('org.gnome.Shell', '/org/gnome/Shell',
        'org.gnome.Shell.Extensions', 'GetExtensionInfo',
        new GLib.Variant('(s)', ['clipboard-manager@dileepa.dev']), null,
        Gio.DBusCallFlags.NONE, 10000, null).get_child_value(0).deepUnpack();
    print('Preferences test: metadata received');
    const extension = extensionManager.createExtensionObject(serialized);
    const preferences = new Preferences({...extension.metadata, dir: extension.dir, path: extension.path});
    extension.stateObj = preferences;
    const settings = preferences.getSettings();
    for (let iteration = 0; iteration < 3; iteration++) {
        const window = new Adw.PreferencesWindow({title: 'Clipboard Manager'});
        preferences.fillPreferencesWindow(window);
        print(`Preferences test: window ${iteration + 1} filled`);
        window.present();
        print(`Preferences test: window ${iteration + 1} presented`);
        await delay(100);
        if (iteration === 0) {
            await verifyClipboard();
            await verifyImageClipboard();
        }
        const rows = widgets(window);
        const count = rows.find(widget => widget instanceof Adw.SpinRow && widget.title === 'Maximum entries');
        const persist = rows.find(widget => widget instanceof Adw.SwitchRow && widget.title === 'Save history on this device');
        assert(count && persist, 'Preferences rows missing');
        count.value = 75 + iteration;
        assert(settings.get_int('history-limit') === 75 + iteration, 'Spin row does not update settings');
        persist.active = true;
        assert(settings.get_boolean('persist-history'), 'Persistence switch is not bound');
        settings.set_boolean('persist-history', false);
        await delay(20);
        assert(!persist.active, 'External setting did not update preferences');
        let dialog = preferences._chooseShortcut(window, settings);
        await delay(20);
        assert(dialog, 'Shortcut dialog did not open');
        dialog.response('disable');
        dialog.close();
        assert(settings.get_strv('open-menu').length === 0, 'Disable shortcut failed');
        await delay(200);
        dialog = preferences._chooseShortcut(window, settings);
        await delay(20);
        const controllers = dialog.observe_controllers();
        let captured = false;
        for (let index = 0; index < controllers.get_n_items(); index++) {
            const controller = controllers.get_item(index);
            if (controller instanceof Gtk.EventControllerKey) {
                controller.emit('key-pressed', Gdk.KEY_v, 0,
                    Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.SHIFT_MASK);
                captured ||= settings.get_strv('open-menu').length > 0;
            }
        }
        assert(captured, 'Shortcut capture did not save an accelerator');
        await delay(200);
        assert(!dialog.visible, 'Captured shortcut dialog remained open');
        if (iteration === 2) {
            settings.set_int('history-limit', 50);
            GLib.file_set_contents(readyFile, 'ready');
            for (let attempts = 0; attempts < 100; attempts++) {
                if (GLib.file_test(`${readyFile}.done`, GLib.FileTest.EXISTS))
                    break;
                await delay(100);
            }
        }
        window.close();
        await delay(20);
    }
    print('PASS: GTK preferences, live bindings, shortcut disable/capture, and three open/close cycles.');
}

try {
    await run();
} catch (error) {
    logError(error);
    System.exit(1);
}

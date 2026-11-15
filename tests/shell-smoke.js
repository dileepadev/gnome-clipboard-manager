// SPDX-License-Identifier: MIT
(async () => {
    const GLib = (await import('gi://GLib')).default;
    const Meta = (await import('gi://Meta')).default;
    const uuid = 'clipboard-manager@dileepa.dev';
    const extension = Main.extensionManager.lookup(uuid).stateObj;
    const delay = milliseconds => new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
    const assert = (condition, message) => {
        if (!condition)
            throw new Error(message);
    };
    const copy = text => {
        const source = Meta.SelectionSourceMemory.new('text/plain;charset=utf-8',
            new GLib.Bytes(new TextEncoder().encode(text)));
        global.display.get_selection().set_owner(Meta.SelectionType.SELECTION_CLIPBOARD, source);
    };
    await delay(100);
    assert(extension._history.size === 0, 'Initial clipboard must not be imported');
    // Match other top-bar status items (for example AppIndicator icons).
    assert(extension._indicator._icon.has_style_class_name('system-status-icon') &&
        extension._indicator._icon.get_parent().has_style_class_name('panel-status-indicators-box'),
        'Panel icon must use the standard status-indicator structure');
    copy('Synthetic note — සිංහල 🙂\nSecond line');
    await delay(100);
    assert(extension._history.size === 1, 'Real Meta selection event not captured');
    const first = extension._history.entries()[0];
    extension._history.togglePin(first.id);
    copy('Another synthetic clipboard entry');
    await delay(100);
    assert(extension._history.size === 2, 'Second clipboard event not captured');
    extension._indicator.open();
    await delay(100);
    assert(extension._indicator.menu.isOpen, 'Menu did not open');
    assert(extension._indicator._rows.size === 2, 'Menu did not render history');
    extension._indicator._search.set_text('another');
    assert(extension._indicator._rows.size === 1, 'Search did not filter history');
    extension._indicator._search.set_text('');
    extension._indicator._copy(first.id);
    await delay(100);
    assert(extension._history.size === 2, 'Copy-back created a duplicate');
    extension._settings.set_boolean('paused', true);
    copy('Synthetic paused copy must not be captured');
    await delay(100);
    assert(extension._history.size === 2, 'Paused copy was captured');
    extension._settings.set_boolean('paused', false);
    await delay(50);
    assert(extension._history.size === 2, 'Resume imported a paused clipboard');
    const pinned = extension._history.entries().find(entry => entry.pinned);
    extension._indicator._callbacks.remove(pinned.id);
    assert(extension._history.size === 1, 'Delete failed');
    extension._settings.set_boolean('persist-history', true);
    await delay(150);
    await extension._storage.flush();
    assert(extension._storage._backend.file.query_exists(null), 'Opt-in history was not saved');
    const [, saved] = extension._storage._backend.file.load_contents(null);
    assert(new TextDecoder().decode(saved.slice(0, 8)) === 'GCMSEAL1', 'Saved history is not encrypted');
    assert(!new TextDecoder('utf-8', {fatal: false}).decode(saved).includes('synthetic'),
        'Saved history contains plaintext clipboard text');
    extension._indicator._callbacks.clear();
    assert(extension._indicator._rows.size === 0, 'Closed menu retained cleared history rows');
    await extension._storage.flush();
    assert(!extension._storage._backend.file.query_exists(null), 'Clear left a saved copy');
    extension._settings.set_boolean('persist-history', false);
    await extension._storage.flush();
    extension._indicator.menu.close();
    for (let iteration = 0; iteration < 10; iteration++) {
        extension.disable();
        assert(!Main.panel.statusArea[uuid], 'Indicator survived disable');
        extension.enable();
        await delay(20);
        assert(extension._history.size === 0, 'Re-enable imported the existing clipboard');
    }
    copy('Pinned: release notes and a useful link');
    await delay(100);
    extension._history.togglePin(extension._history.entries()[0].id);
    copy('A short synthetic note');
    await delay(100);
    copy('Multiline example\nSecond line with an emoji 🙂');
    await delay(100);
    extension._indicator.open();
    await delay(150);
    return {
        shell: 'GNOME 51',
        checks: ['native Meta selection capture', 'Unicode/multiline text', 'pinning',
            'menu rendering', 'search', 'copy-back deduplication', 'pause/resume', 'delete',
            'opt-in persistence', 'clear persisted history', 'ten disable/enable cycles'],
        historyEntries: extension._history.size,
        panelWidth: extension._indicator.width,
        panelIconWidth: extension._indicator._icon.width,
        versionValidationDisabled: global.settings.get_boolean('disable-extension-version-validation'),
    };
})()

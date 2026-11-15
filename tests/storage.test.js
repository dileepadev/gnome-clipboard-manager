// SPDX-License-Identifier: MIT
// These tests use only a fresh temporary directory, never the user's history.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {decodeHistory, encodeHistory, History} from '../history.js';
import {Persistence} from '../persistence.js';
import {FileBackend} from '../storage.js';
import {BLUE_PNG} from './fixtures.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function removeTree(directory) {
    const info = directory.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (info.get_file_type() === Gio.FileType.DIRECTORY) {
        const enumerator = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        let child;
        while ((child = enumerator.next_file(null)))
            removeTree(directory.get_child(child.get_name()));
        enumerator.close(null);
    }
    directory.delete(null);
}

async function run() {
    const temporary = GLib.dir_make_tmp('clipboard-manager-storage-XXXXXX');
    const root = Gio.File.new_for_path(temporary);
    const backend = new FileBackend(`${temporary}/data/history`);
    try {
        assert(await backend.read() === null, 'Missing history must be empty');
        const entries = [{text: 'synthetic\nසිංහල 🙂', pinned: true}];
        await backend.write(encodeHistory(entries));
        assert(JSON.stringify(decodeHistory(await backend.read())) === JSON.stringify(entries),
            'Unicode history round trip');
        const directoryMode = backend.directory.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE,
            null).get_attribute_uint32('unix::mode') & 0o777;
        const fileMode = backend.file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE,
            null).get_attribute_uint32('unix::mode') & 0o777;
        assert(directoryMode === 0o700, 'Directory must be private');
        assert(fileMode === 0o600, 'History file must be private');
        await backend.write(encodeHistory([{text: 'replacement', pinned: false}]));
        assert(decodeHistory(await backend.read())[0].text === 'replacement', 'Atomic replacement');
        assert(!backend.file.get_parent().get_child('history.json~').query_exists(null), 'No backup copies');
        const images = [{type: 'image', mimeType: 'image/png', data: BLUE_PNG,
            width: 160, height: 90, pinned: true}];
        await backend.write(encodeHistory(images));
        assert(JSON.stringify(decodeHistory(await backend.read())) === JSON.stringify(images),
            'PNG bytes and pins must survive disk round trip');
        await backend.remove();
        await backend.remove();
        assert(await backend.read() === null, 'Deletion is idempotent');

        const symlink = new FileBackend(`${temporary}/linked`);
        symlink.directory.make_symbolic_link(backend.directory.get_path(), null);
        let rejected = false;
        try {
            await symlink.write('synthetic');
        } catch {
            rejected = true;
        }
        assert(rejected, 'A symlinked history directory must be rejected');
        symlink.destroy();

        const history = new History();
        const store = new Persistence(history, backend, () => {
            throw new Error('Unexpected storage failure');
        });
        await store.setEnabled(true);
        for (let index = 0; index < 20; index++)
            history.add(`synthetic burst ${index}`);
        store.discardLoad();
        history.clear();
        await store.flush();
        assert(await backend.read() === null, 'Clear must win over queued writes');
        history.add('saved before disable');
        await store.close();
        history.destroy();
        const reload = new FileBackend(`${temporary}/data/history`);
        assert(decodeHistory(await reload.read())[0].text === 'saved before disable', 'Close drains final save');
        reload.destroy();
        print('PASS: GJS storage round trip, permissions, replacement, deletion, symlink rejection, and write ordering.');
    } finally {
        backend.destroy();
        removeTree(root);
    }
}

const loop = GLib.MainLoop.new(null, false);
let failed = false;
run().catch(error => {
    logError(error);
    failed = true;
}).finally(() => loop.quit());
loop.run();
if (failed)
    System.exit(1);

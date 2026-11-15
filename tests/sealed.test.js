// SPDX-License-Identifier: MIT
// Encrypted persistence tests: a fresh temporary directory and an in-memory key
// store, never the user's history or keyring.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {MAGIC} from '../cipher.js';
import {decodeHistory, encodeHistory} from '../history.js';
import {SealedBackend} from '../sealed.js';
import {FileBackend} from '../storage.js';
import {BLUE_PNG} from './fixtures.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function memoryKeys() {
    return {
        value: null,
        lookups: 0,
        async lookup() {
            this.lookups++;
            return this.value;
        },
        async store(value) {
            this.value = value;
        },
        async clear() {
            this.value = null;
        },
    };
}

async function rejects(promise, message) {
    try {
        await promise;
    } catch {
        return;
    }
    throw new Error(message);
}

function bytesOf(file) {
    return file.load_contents(null)[1];
}

function contains(haystack, needle) {
    const text = new TextEncoder().encode(needle);
    outer: for (let index = 0; index <= haystack.length - text.length; index++) {
        for (let offset = 0; offset < text.length; offset++) {
            if (haystack[index + offset] !== text[offset])
                continue outer;
        }
        return true;
    }
    return false;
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
    const temporary = GLib.dir_make_tmp('clipboard-manager-sealed-XXXXXX');
    const directory = `${temporary}/data`;
    const keys = memoryKeys();
    const backend = new SealedBackend({directory, keyStore: keys});
    try {
        assert(await backend.read() === null, 'Missing history must be empty');

        // Legacy plaintext history is read, then replaced by the encrypted file.
        const legacy = new FileBackend(directory, 'history.json');
        const secret = 'synthetic secret සිංහල 🙂';
        await legacy.write(encodeHistory([{text: secret, pinned: true}]));
        assert(decodeHistory(await backend.read())[0].text === secret, 'Legacy history must load');
        await backend.write(encodeHistory([{text: secret, pinned: true}]));
        assert(!legacy.file.query_exists(null), 'Legacy plaintext must be removed after sealing');
        legacy.destroy();

        const sealed = bytesOf(backend.file);
        assert(MAGIC.every((value, index) => sealed[index] === value), 'Sealed file header');
        assert(!contains(sealed, 'synthetic secret'), 'Plaintext must not appear on disk');
        assert(keys.value?.length === 128, 'A 64-byte key must be stored in the key store');
        const mode = backend.file.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null)
            .get_attribute_uint32('unix::mode') & 0o777;
        assert(mode === 0o600, 'Sealed file must be private');

        // Fresh nonce per save: the same contents encrypt differently.
        await backend.write(encodeHistory([{text: secret, pinned: true}]));
        const again = bytesOf(backend.file);
        assert(GLib.base64_encode(again) !== GLib.base64_encode(sealed), 'Nonce must change per save');

        // A new instance (next login) decrypts with the stored key.
        const images = [{type: 'image', mimeType: 'image/png', data: BLUE_PNG, width: 160, height: 90, pinned: false},
            {text: 'x'.repeat(600000), pinned: false}];
        await backend.write(encodeHistory(images));
        const reopened = new SealedBackend({directory, keyStore: keys});
        assert(JSON.stringify(decodeHistory(await reopened.read())) === JSON.stringify(images),
            'Multi-slice image/text round trip');

        // Tampering and wrong keys are rejected before decryption.
        const tampered = bytesOf(backend.file);
        tampered[MAGIC.length + 20] ^= 1;
        backend.file.replace_contents(tampered, null, false, Gio.FileCreateFlags.NONE, null);
        await rejects(new SealedBackend({directory, keyStore: keys}).read(), 'Tampered file must be rejected');
        await backend.write(encodeHistory(images));
        const otherKeys = memoryKeys();
        otherKeys.value = 'ab'.repeat(64);
        await rejects(new SealedBackend({directory, keyStore: otherKeys}).read(), 'Wrong key must be rejected');
        await rejects(new SealedBackend({directory, keyStore: memoryKeys()}).read(), 'Missing key must be rejected');

        // A locked or unavailable keyring never causes a plaintext write.
        const failing = memoryKeys();
        failing.lookup = async () => {
            throw new Error('Synthetic locked keyring');
        };
        const blocked = new SealedBackend({directory: `${temporary}/blocked`, keyStore: failing});
        await rejects(blocked.write(encodeHistory([{text: secret, pinned: false}])), 'Write without key must fail');
        assert(!blocked.file.query_exists(null) &&
            !blocked.directory.get_child('history.json').query_exists(null), 'Nothing written without a key');
        blocked.destroy();

        // Removing history deletes the file and forgets the key.
        await backend.remove();
        await backend.remove();
        assert(!backend.file.query_exists(null) && keys.value === null, 'Remove deletes file and key');
        assert(await backend.read() === null, 'Removed history must be empty');
        reopened.destroy();
        print('PASS: GJS encrypted persistence: legacy migration, no plaintext on disk, per-save nonce, multi-slice round trip, tamper/wrong-key/missing-key rejection, no write without a key, and key removal.');
    } finally {
        backend.destroy();
        removeTree(Gio.File.new_for_path(temporary));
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

#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Smoke-test a packaged extension in a private, headless GNOME Shell session.

Requires GNOME Shell, software rendering, PyGObject, and dbus-broker-launch.
Never connects to the desktop's D-Bus or Wayland sockets. Artifacts stay in /tmp.
"""

from pathlib import Path
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import zipfile

from package import ROOT, build


def broker_child(descriptor, configuration):
    os.dup2(descriptor, 3)
    os.set_inheritable(3, True)
    os.environ["LISTEN_PID"] = str(os.getpid())
    os.environ["LISTEN_FDS"] = "1"
    os.execv("/usr/bin/dbus-broker-launch", ["dbus-broker-launch", "--scope", "user",
                                           f"--config-file={configuration}"])


if len(sys.argv) > 1 and sys.argv[1] == "--broker-child":
    broker_child(int(sys.argv[2]), sys.argv[3])
    sys.exit(1)

from gi.repository import Gio, GLib  # noqa: E402

temporary = Path(tempfile.mkdtemp(prefix="clipboard-shell-test-"))
# No service directories: missing desktop services must fail immediately rather
# than trying to activate host-installed services through a nonexistent systemd.
(temporary / "bus.conf").write_text('''<busconfig>
  <type>session</type>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*"/>
    <allow receive_sender="*"/>
    <allow own="*"/>
  </policy>
</busconfig>''')
uuid = "clipboard-manager@dileepa.dev"
environment = os.environ.copy()
# Use the system's GSettings schemas and data directories. Sandboxed launchers
# (for example an editor installed as a snap) point these at their own older
# copies, which makes GNOME Shell abort on missing keys.
environment["XDG_DATA_DIRS"] = "/usr/local/share:/usr/share"
for name in ["DISPLAY", "WAYLAND_DISPLAY", "AT_SPI_BUS_ADDRESS", "SESSION_MANAGER",
             "GSETTINGS_SCHEMA_DIR", "GIO_MODULE_DIR", "GTK_PATH", "GTK_EXE_PREFIX",
             "GDK_PIXBUF_MODULE_FILE", "LOCPATH"]:
    environment.pop(name, None)
for name, directory in {
    "XDG_DATA_HOME": "data", "XDG_CONFIG_HOME": "config", "XDG_CACHE_HOME": "cache",
    "XDG_RUNTIME_DIR": "runtime",
}.items():
    location = temporary / directory
    location.mkdir(mode=0o700)
    environment[name] = str(location)
environment.update({
    "DBUS_SESSION_BUS_ADDRESS": f"unix:path={temporary}/bus",
    "DBUS_SYSTEM_BUS_ADDRESS": f"unix:path={temporary}/bus",
    "GSETTINGS_BACKEND": "memory",
    "XDG_SESSION_TYPE": "wayland",
    "LIBGL_ALWAYS_SOFTWARE": "1",
    "GALLIUM_DRIVER": "llvmpipe",
    "NO_AT_BRIDGE": "1",
    "GIO_USE_VFS": "local",
    "GTK_A11Y": "none",
    "GDK_BACKEND": "wayland",
    "GSK_RENDERER": "cairo",
})

install = temporary / "data/gnome-shell/extensions" / uuid
with zipfile.ZipFile(build(temporary / "package")) as archive:
    archive.extractall(install)

# A test-only helper enables Eval on this private bus. It is never packaged with
# the product and cannot affect the user's Shell or its unsafe-mode setting.
helper_uuid = "clipboard-test-harness@tests.invalid"
helper = install.parent / helper_uuid
helper.mkdir()
(helper / "metadata.json").write_text(json.dumps({
    "uuid": helper_uuid, "name": "Private test harness", "description": "Test only",
    "shell-version": ["51"],
}))
(helper / "extension.js").write_text(
    "import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';\n"
    "export default class Harness extends Extension {\n"
    "enable() { global.context.unsafe_mode = true; }\n"
    "disable() { global.context.unsafe_mode = false; }\n}\n")

listener = socket.socket(socket.AF_UNIX)
listener.bind(str(temporary / "bus"))
listener.listen(16)
broker_log = (temporary / "broker.log").open("w")
shell_log = (temporary / "shell.log").open("w")
processes = []


def call(destination, object_path, interface, method, parameters=None):
    return connection.call_sync(destination, object_path, interface, method, parameters,
                                None, Gio.DBusCallFlags.NONE, 20000, None).unpack()


def evaluate(code):
    success, result = call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell", "Eval",
                           GLib.Variant("(s)", (code,)))
    if not success:
        raise RuntimeError(f"Shell evaluation failed: {result}")
    return json.loads(result) if result else None


def screenshot_area(expression, destination):
    bounds = evaluate(expression)
    x, y, width, height = [int(value) for value in bounds]
    x0, y0 = max(0, x - 8), max(0, y - 8)
    width = min(1280, x + width + 8) - x0
    height = min(900, y + height + 8) - y0
    call("org.gnome.Shell", "/org/gnome/Shell/Screenshot", "org.gnome.Shell.Screenshot",
         "ScreenshotArea", GLib.Variant("(iiiibs)", (x0, y0, width, height, False, str(destination))))


try:
    broker = subprocess.Popen([
        "/usr/bin/python3", __file__, "--broker-child", str(listener.fileno()), str(temporary / "bus.conf")
    ], pass_fds=(listener.fileno(),), env=environment, stdout=broker_log, stderr=broker_log,
        start_new_session=True)
    processes.append(broker)
    # A private, unlocked keyring (throwaway password) for encrypted persistence.
    # It stores its files in the temporary XDG data directory only.
    keyring_log = (temporary / "keyring.log").open("w")
    keyring = subprocess.Popen([
        "gnome-keyring-daemon", "--foreground", "--components=secrets", "--unlock",
    ], env=environment, stdin=subprocess.PIPE, stdout=keyring_log, stderr=keyring_log,
        start_new_session=True)
    keyring.stdin.write(b"private-test-session")
    keyring.stdin.close()
    processes.append(keyring)
    connection = Gio.DBusConnection.new_for_address_sync(
        environment["DBUS_SESSION_BUS_ADDRESS"],
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
        None, None)
    shell = subprocess.Popen([
        "gnome-shell", "--headless", "--wayland", "--no-x11", "--virtual-monitor=1280x900",
        "--wayland-display=clipboard-test",
    ], env=environment, stdout=shell_log, stderr=shell_log, start_new_session=True)
    processes.append(shell)
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        if shell.poll() is not None:
            raise RuntimeError(f"Headless Shell exited with status {shell.returncode}")
        owned = call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                     "NameHasOwner", GLib.Variant("(s)", ("org.gnome.Shell",)))[0]
        if owned:
            break
        time.sleep(0.1)
    else:
        raise RuntimeError("Headless Shell did not become ready")
    deadline = time.monotonic() + 40
    while True:
        try:
            if call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions",
                    "GetExtensionInfo", GLib.Variant("(s)", (helper_uuid,)))[0]:
                break
        except GLib.Error:
            pass  # The name is acquired before the JavaScript service is exported.
        if time.monotonic() >= deadline:
            raise RuntimeError("Test helper was not discovered")
        time.sleep(0.1)
    call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions",
         "EnableExtension", GLib.Variant("(s)", (helper_uuid,)))
    while not call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell", "Eval",
                   GLib.Variant("(s)", ("1",)))[0]:
        if time.monotonic() >= deadline:
            raise RuntimeError("Test helper did not enable")
        time.sleep(0.1)
    deadline = time.monotonic() + 20
    while not evaluate(f"Boolean(Main.extensionManager.lookup('{uuid}'))"):
        if time.monotonic() >= deadline:
            raise RuntimeError("Packaged extension was not discovered")
        time.sleep(0.1)
    call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions",
         "EnableExtension", GLib.Variant("(s)", (uuid,)))
    deadline = time.monotonic() + 10
    while not evaluate(f"Boolean(Main.extensionManager.lookup('{uuid}').stateObj?._indicator)"):
        errors = evaluate(f"Main.extensionManager.lookup('{uuid}').errors")
        if errors:
            raise RuntimeError(f"Extension initialization errors: {errors}")
        if time.monotonic() >= deadline:
            raise RuntimeError("Extension did not enable")
        time.sleep(0.1)
    result = evaluate((ROOT / "tests/shell-smoke.js").read_text())
    print(json.dumps(result, indent=2), flush=True)
    screenshot = temporary / "menu.png"
    try:
        screenshot_area(f"(() => {{const actor = Main.extensionManager.lookup('{uuid}').stateObj._indicator.menu.actor; return [...actor.get_transformed_position(), ...actor.get_size()];}})()",
                        screenshot)
        print(f"Screenshot: {screenshot}", flush=True)
    except Exception as error:
        print(f"Screenshot unavailable: {error}", flush=True)
    evaluate(f"Main.extensionManager.lookup('{uuid}').stateObj._indicator.menu.close()")
    preferences_log = (temporary / "preferences.log").open("w")
    preferences_environment = environment | {
        "WAYLAND_DISPLAY": "clipboard-test",
        "GI_TYPELIB_PATH": "/usr/lib/gnome-shell:/usr/lib/gnome-shell/girepository-1.0",
        "LD_LIBRARY_PATH": "/usr/lib/gnome-shell",
    }
    ready_file = temporary / "preferences-ready"
    preferences = subprocess.Popen([
        "gjs", "-m", str(ROOT / "tests/preferences-smoke.js"), str(install), str(ready_file)
    ], env=preferences_environment, stdout=preferences_log, stderr=preferences_log,
        start_new_session=True)
    processes.append(preferences)
    deadline = time.monotonic() + 40
    while not ready_file.exists() and preferences.poll() is None:
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Preferences test timed out: {(temporary / 'preferences.log').read_text()}")
        time.sleep(0.1)
    if not ready_file.exists():
        preferences_log.close()
        raise RuntimeError((temporary / "preferences.log").read_text())
    time.sleep(0.3)
    try:
        screenshot_area("(() => {const window = global.get_window_actors().map(actor => actor.meta_window).find(item => item.get_title() === 'Clipboard Manager'); const rect = window.get_frame_rect(); return [rect.x, rect.y, rect.width, rect.height];})()",
                        temporary / "preferences.png")
    finally:
        Path(f"{ready_file}.done").write_text("done")
    preferences.wait(timeout=10)
    preferences_log.close()
    if preferences.returncode:
        raise RuntimeError((temporary / "preferences.log").read_text())
    print((temporary / "preferences.log").read_text().strip(), flush=True)
    evaluate(f"Main.extensionManager.lookup('{uuid}').stateObj._indicator.open()")
    time.sleep(0.4)
    screenshot_area(f"(() => {{const actor = Main.extensionManager.lookup('{uuid}').stateObj._indicator.menu.actor; return [...actor.get_transformed_position(), ...actor.get_size()];}})()",
                    temporary / "images-menu.png")
    # Confirm teardown through the extension manager as well as direct cycles.
    call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions",
         "DisableExtension", GLib.Variant("(s)", (uuid,)))
    print("PASS: packaged extension in an isolated GNOME Shell session", flush=True)
finally:
    for process in reversed(processes):
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=5)
    listener.close()
    broker_log.close()
    shell_log.close()
    print(f"Runtime artifacts: {temporary}", flush=True)
    if sys.exc_info()[0]:
        print((temporary / "shell.log").read_text()[-6000:], file=sys.stderr)

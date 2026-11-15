#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Run checks without installing JavaScript dependencies or touching clipboard data."""

from pathlib import Path
import json
import os
import shutil
import subprocess
import tempfile
import zipfile

from package import ROOT, RUNTIME_FILES, build


def run(command, **options):
    subprocess.run(command, cwd=ROOT, check=True, **options)


for source in sorted([*ROOT.glob("*.js"), *(ROOT / "tests").glob("*.js")]):
    run(["node", "--input-type=module", "--check"], input=source.read_bytes())
print("PASS: JavaScript syntax", flush=True)
for test in sorted((ROOT / "tests").glob("*.test.mjs")):
    run(["node", str(test)])
run(["gjs", "-m", "tests/storage.test.js"])
run(["gjs", "-m", "tests/sealed.test.js"])

# St/Meta tests run where the GNOME Shell libraries are installed; CI can still
# exercise real Gio persistence without installing a desktop environment.
typelibs = sorted(Path("/usr/lib").glob("**/St-*.typelib"))
if typelibs:
    st_directory = typelibs[-1].parent
    meta = sorted(Path("/usr/lib").glob("**/Meta-*.typelib"))
    if meta:
        directories = [str(st_directory), str(meta[-1].parent)]
        env = os.environ.copy()
        env["GI_TYPELIB_PATH"] = ":".join(directories + [env.get("GI_TYPELIB_PATH", "")])
        env["LD_LIBRARY_PATH"] = ":".join(directories + [env.get("LD_LIBRARY_PATH", "")])
        run(["gjs", "-m", "tests/clipboard.test.js"], env=env)
else:
    print("SKIP: St/Meta transfer adapter (GNOME Shell libraries are not installed)", flush=True)

# Every file with translatable text must be listed for the translation template.
potfiles = (ROOT / "po" / "POTFILES.in").read_text().split()
for source in ROOT.glob("*.js"):
    if "_('" in source.read_text():
        assert source.name in potfiles, f"{source.name} has translatable text but is not in po/POTFILES.in"
print("PASS: translation file list covers every file with translatable text", flush=True)
metadata = json.loads((ROOT / "metadata.json").read_text())
assert metadata["uuid"] == "clipboard-manager@dileepa.dev"
assert "51" in metadata["shell-version"]
assert all(version.isdecimal() for version in metadata["shell-version"])
assert "version" not in metadata, "extensions.gnome.org manages integer submission versions"
assert metadata["settings-schema"] == "org.gnome.shell.extensions.clipboard-manager"
with tempfile.TemporaryDirectory(prefix="clipboard-check-") as temporary:
    target = Path(temporary)
    first = build(target / "first")
    second = build(target / "second")
    assert first.read_bytes() == second.read_bytes(), "Package is not reproducible"
    with zipfile.ZipFile(first) as archive:
        assert set(archive.namelist()) == set(RUNTIME_FILES) | {"schemas/gschemas.compiled"}
        assert archive.testzip() is None
        extracted = target / "installed" / metadata["uuid"]
        archive.extractall(extracted)
    env = os.environ | {"GSETTINGS_SCHEMA_DIR": str(extracted / "schemas"), "GSETTINGS_BACKEND": "memory"}
    defaults = subprocess.check_output([
        "gsettings", "get", metadata["settings-schema"], "persist-history"
    ], env=env, text=True).strip()
    assert defaults == "false"
    shutil.rmtree(extracted)
print("PASS: metadata, strict schemas, memory-only default, reproducible ZIP, and package contents", flush=True)

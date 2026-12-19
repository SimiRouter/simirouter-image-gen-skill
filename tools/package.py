#!/usr/bin/env python3
"""Build and smoke-test the distributable Skill archives with the standard library."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "simirouter-image-gen/"
REQUIRED = {
    "SKILL.md",
    "README.md",
    "INSTALL.md",
    "version.json",
    "examples/wechat-spring-tea.png",
    "scripts/image-gen.mjs",
    "scripts/run.ps1",
    "scripts/run.sh",
    "scripts/vendor/pngjs.cjs",
    "scripts/vendor/smol-toml.cjs",
}
WINDOWS_NODE_HASH = "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e"


def discover_files():
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z"], cwd=ROOT
    ).decode("utf-8").strip("\0").split("\0")
    discovered = set()
    for name in tracked:
        file = PurePosixPath(name)
        if (file.parent.as_posix(), file.suffix) in {
            ("scripts", ".mjs"), ("references", ".md")
        }:
            discovered.add(name)
    missing = {"scripts/image-gen.mjs"} - discovered
    if missing:
        raise ValueError("Required scripts must be tracked by Git")
    return sorted(REQUIRED | discovered)


def contents(runtime):
    entries = {}
    for name in discover_files():
        source = ROOT / name
        if not source.is_file() or source.is_symlink():
            raise ValueError(f"Missing package file or unexpected symlink: {name}")
        data = source.read_bytes()
        if source.suffix != ".png":
            data = data.replace(b"\r\n", b"\n")
        entries[PREFIX + name] = data
    if runtime:
        for name in ("node.exe", "LICENSE"):
            file = runtime / name
            if not file.is_file() or file.is_symlink():
                raise ValueError(f"Missing portable runtime file: {file}")
            entries[PREFIX + "runtime/" + name] = file.read_bytes()
        node = entries[PREFIX + "runtime/node.exe"]
        if hashlib.sha256(node).hexdigest() != WINDOWS_NODE_HASH:
            raise ValueError("Expected the official Node.js 24.24.0 Windows x64 executable")
    return entries


def write_zip(destination, entries):
    with zipfile.ZipFile(destination, "w") as bundle:
        for name, data in sorted(entries.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            mode = 0o100755 if name.endswith(("/run.sh", "/node.exe")) else 0o100644
            info.external_attr = mode << 16
            bundle.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def verify_zip(archive, expected):
    with zipfile.ZipFile(archive) as bundle:
        entries = bundle.namelist()
        if len(entries) != len(expected) or set(entries) != set(expected):
            raise ValueError("Archive file list differs from the repository allowlist")
        invalid = bundle.testzip()
        if invalid:
            raise ValueError(f"Archive CRC verification failed: {invalid}")
        for name, data in expected.items():
            if bundle.read(name) != data:
                raise ValueError(f"Archive content differs from source: {name}")


def smoke_test(archive, portable):
    with tempfile.TemporaryDirectory(prefix="simirouter-release-") as directory:
        root = Path(directory)
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(root)
        work = root / "work"
        work.mkdir()
        skill = root / PREFIX
        # Only retain platform environment variables needed to start executables.
        platform_vars = {"systemroot", "windir", "systemdrive", "comspec", "path", "pathext"}
        env = {key: value for key, value in os.environ.items() if key.lower() in platform_vars}
        env.update({
            "HOME": str(work),
            "USERPROFILE": str(work),
            "CODEX_HOME": str(work),
            "SIMIROUTER_OFFLINE": "1",
            "SIMIROUTER_RUNTIME_CACHE": str(work / "runtime-cache"),
        })
        if portable and os.name == "nt":
            system = Path(os.environ["SystemRoot"]) / "System32"
            powershell = system / "WindowsPowerShell/v1.0/powershell.exe"
            env = {key: value for key, value in env.items() if key.lower() != "path"}
            env["Path"] = str(system)
            command = [
                str(powershell), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                "-File", str(skill / "scripts/run.ps1")
            ]
        else:
            node = shutil.which("node")
            if not node:
                raise ValueError("Archive smoke test needs Node.js on this build machine")
            command = [node, str(skill / "scripts/image-gen.mjs")]

        def run(option):
            result = subprocess.run(
                [*command, option], cwd=work, env=env, check=True,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30
            )
            return result.stdout.decode("utf-8").strip()

        version = json.loads((skill / "version.json").read_text(encoding="utf-8"))["version"]
        printed = run("--version")
        try:
            payload = json.loads(printed)
        except json.JSONDecodeError:
            payload = printed
        actual = payload.get("version") if isinstance(payload, dict) else payload
        if not isinstance(actual, str) or version not in actual.split() + [actual.removeprefix("v")]:
            raise ValueError(f"Archive version output does not match version.json: {printed}")
        styles = json.loads(run("--list-styles"))
        if not isinstance(styles.get("styles"), dict) or len(styles["styles"]) < 36:
            raise ValueError("Archive returned an incomplete style catalog")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="destination or archive to verify")
    parser.add_argument("--portable-win-x64", type=Path, metavar="DIR",
                        help="include the official Node.js 24.24.0 x64 node.exe and LICENSE")
    parser.add_argument("--check", action="store_true", help="verify existing archive and run its CLI")
    args = parser.parse_args()
    name = "simirouter-image-gen"
    if args.portable_win_x64:
        name += "-win-x64-portable"
    output = args.output or ROOT / (name + ".zip")

    try:
        entries = contents(args.portable_win_x64)
        if args.check:
            verify_zip(output, entries)
            smoke_test(output, args.portable_win_x64)
        else:
            output.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(prefix=".simirouter-package-", dir=output.parent) as staging:
                candidate = Path(staging) / "package.zip"
                write_zip(candidate, entries)
                verify_zip(candidate, entries)
                smoke_test(candidate, args.portable_win_x64)
                candidate.replace(output)
    except subprocess.CalledProcessError as error:
        if error.stderr:
            parser.exit(1, error.stderr.decode("utf-8", errors="replace") + "\n")
        parser.exit(1, f"{error}\n")
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, subprocess.TimeoutExpired) as error:
        parser.exit(1, f"{error}\n")
    print(f"{output}: {len(entries)} files verified, CRC and CLI checks passed")


if __name__ == "__main__":
    main()

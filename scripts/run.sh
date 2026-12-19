#!/bin/sh
set -eu
scripts=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
cli="$scripts/image-gen.mjs"
if [ -x "$scripts/../runtime/node" ]; then
    exec "$scripts/../runtime/node" "$cli" "$@"
fi

# Search each PATH entry in case an older Node.js shadows a compatible one.
remaining=${PATH-}
while :; do
    entry=${remaining%%:*}
    candidate="${entry:-.}/node"
    if [ -x "$candidate" ] && [ -f "$candidate" ]; then
        detected=$("$candidate" --version 2>/dev/null || :)
        case "$detected" in
            v[0-9]*.*)
                major=${detected#v}
                major=${major%%.*}
                case "$major" in
                    *[!0-9]*) ;;
                    *) if [ "$major" -ge 20 ]; then exec "$candidate" "$cli" "$@"; fi ;;
                esac ;;
        esac
    fi
    case "$remaining" in *:*) remaining=${remaining#*:} ;; *) break ;; esac
done

version='24.24.0'
# Official manifest at https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
case "$(uname -s):$(uname -m)" in
    Darwin:arm64) platform=darwin-arm64; expected=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
    Darwin:x86_64) platform=darwin-x64; expected=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
    Linux:aarch64|Linux:arm64) platform=linux-arm64; expected=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
    Linux:x86_64)
        platform=linux-x64
        expected=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937
        if [ -e /lib/ld-musl-x86_64.so.1 ]; then
            platform=linux-x64-musl
            expected=d1925d6e631a2182b4982b0fd694e4e8a5aedee3dae26c82d5f47b13acc616b6
        fi ;;
    *) printf '%s\n' 'This platform needs a local Node.js 20+ runtime.' >&2; exit 1 ;;
esac
cache=${SIMIROUTER_RUNTIME_CACHE:-${XDG_CACHE_HOME:-"$HOME/.cache"}/simirouter-image-gen/runtime}
case "$cache" in /*) ;; *) cache="$(pwd)/$cache" ;; esac
name="node-v$version-$platform"
target="$cache/$name"
runtime="$target/bin/node"
if [ ! -x "$runtime" ]; then
    if [ "${SIMIROUTER_OFFLINE:-}" = 1 ]; then
        printf '%s\n' 'No compatible Node.js found. Runtime downloads disabled by SIMIROUTER_OFFLINE=1.' >&2
        exit 1
    fi
    for tool in curl tar mktemp; do
        command -v "$tool" >/dev/null 2>&1 || { printf 'Missing runtime setup command: %s\n' "$tool" >&2; exit 1; }
    done
    if command -v sha256sum >/dev/null 2>&1; then
        sha256() { sha256sum; }
    elif command -v shasum >/dev/null 2>&1; then
        sha256() { shasum -a 256; }
    else
        printf '%s\n' 'Runtime setup needs sha256sum or shasum.' >&2
        exit 1
    fi
    umask 077
    mkdir -p "$cache"
    stage=$(mktemp -d "$cache/.stage.XXXXXXXX")
    lock="$target.lock"
    locked=''
    cleanup() {
        if [ -n "$locked" ]; then rmdir -- "$lock"; fi
        case "$stage" in "$cache"/.stage.*) rm -rf -- "$stage" ;; esac
    }
    trap cleanup EXIT
    trap 'exit 1' HUP INT TERM
    archive="$stage/$name.tar.gz"
    printf 'Fetching portable Node.js v%s for %s...\n' "$version" "$platform" >&2
    curl --fail --silent --show-error --proto '=https' --max-time 180 --output "$archive" "https://nodejs.org/dist/v$version/$name.tar.gz"
    actual=$(sha256 < "$archive")
    if [ "${actual%% *}" != "$expected" ]; then
        printf '%s\n' 'Portable runtime checksum mismatch.' >&2
        exit 1
    fi
    tar -xzf "$archive" -C "$stage" "$name/bin/node" "$name/LICENSE"
    tries=0
    while [ ! -x "$runtime" ]; do
        if mkdir "$lock" 2>/dev/null; then
            locked=1
            if [ ! -x "$runtime" ]; then
                if [ -e "$target" ]; then
                    printf '%s\n' 'Portable runtime cache is incomplete. Use a fresh cache directory.' >&2
                    exit 1
                fi
                mv "$stage/$name" "$target"
            fi
            break
        fi
        tries=$((tries + 1))
        if [ "$tries" -ge 10 ]; then printf '%s\n' 'Runtime cache is busy. Try another cache.' >&2; exit 1; fi
        sleep 1
    done
    cleanup
    trap - EXIT HUP INT TERM
fi
exec "$runtime" "$cli" "$@"
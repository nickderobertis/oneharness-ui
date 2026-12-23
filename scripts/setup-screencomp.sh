#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
readonly ROOT
versions_file="$ROOT/scripts/visual-docs-versions.env"
readonly versions_file
SCREENCOMP_VERSION="$(sed -n 's/^SCREENCOMP_VERSION=//p' "$versions_file")"
[[ "$SCREENCOMP_VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] \
  || { echo "screencomp setup: invalid pinned version; correct scripts/visual-docs-versions.env" >&2; exit 2; }
readonly SCREENCOMP_VERSION
[[ -n "${HOME:-}" && "$HOME" = /* && "${#HOME}" -le 4096 ]] \
  || { echo "screencomp setup: HOME must be an absolute path of reasonable length" >&2; exit 2; }
readonly INSTALL_DIR="$HOME/.local/bin"
readonly INSTALLER_SHA256="dd4e02daf93c3f056b84b0555c03c60b8e8bfb29ecb462e7dfa4b84fd84202b4"
temporary_root="${TMPDIR:-/tmp}"
[[ "$temporary_root" = /* && "${#temporary_root}" -le 4096 && -d "$temporary_root" && ! -L "$temporary_root" ]] \
  || { echo "screencomp setup: TMPDIR must be an absolute, existing non-symlink directory" >&2; exit 2; }
readonly temporary_root
installer="$(mktemp "$temporary_root/screencomp-install.XXXXXX")"
readonly installer
shim_dir="$(mktemp -d "$temporary_root/screencomp-unzip.XXXXXX")"
readonly shim_dir
trap 'rm -rf "$installer" "$shim_dir"' EXIT

# The installer extracts Windows releases with `unzip -q ARCHIVE -d DEST`, which current Windows runner
# images no longer ship. Windows' own tar.exe (bsdtar) reads zip archives, so stand it in for that call.
windows_root="${SYSTEMROOT:-${WINDIR:-}}"
if [ -n "$windows_root" ] && command -v cygpath >/dev/null 2>&1; then windows_root="$(cygpath -u "$windows_root")"; fi
windows_tar="$windows_root/System32/tar.exe"
if ! command -v unzip >/dev/null 2>&1 && [ -n "$windows_root" ] && [ -x "$windows_tar" ]; then
  cat >"$shim_dir/unzip" <<SHIM
#!/usr/bin/env bash
set -euo pipefail
[ "\$#" -eq 4 ] && [ "\$1" = -q ] && [ "\$3" = -d ] \\
  || { echo "screencomp setup: the unzip stand-in supports only 'unzip -q ARCHIVE -d DEST'" >&2; exit 2; }
mkdir -p "\$4"
"$windows_tar" -xf "\$2" -C "\$4"
SHIM
  chmod +x "$shim_dir/unzip"
  PATH="$shim_dir:$PATH"
fi

curl -fsSL "https://raw.githubusercontent.com/nickderobertis/screencomp/${SCREENCOMP_VERSION}/scripts/install.sh" \
  -o "$installer" \
  || { echo "screencomp setup: installer download failed; verify GitHub access and retry" >&2; exit 1; }
if ! actual_sha256="$(bun -e 'const file = Bun.file(process.argv[1]); console.log(new Bun.CryptoHasher("sha256").update(await file.arrayBuffer()).digest("hex"))' "$installer")"; then
  echo "screencomp setup: checksum calculation failed; restore the pinned Bun installation and retry" >&2
  exit 1
fi
[ "$actual_sha256" = "$INSTALLER_SHA256" ] \
  || { echo "screencomp setup: installer checksum mismatch; do not execute the download" >&2; exit 1; }
sh "$installer" --version "$SCREENCOMP_VERSION" --to "$INSTALL_DIR" >/dev/null \
  || { echo "screencomp setup: verified installer failed; inspect the release assets and retry" >&2; exit 1; }

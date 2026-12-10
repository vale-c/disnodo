#!/bin/sh
# Builds Disnodo from the latest master into ~/.local/share/disnodo/versions/<commit> and points
# ~/.local/share/disnodo/current, which the desktop launcher opens, at it. An older version stays
# while anything runs from it, such as sessions kept running through the update; the rest go.
#
# It builds in a clone of its own (DISNODO_BUILD_DIR, by default ~/.local/share/disnodo/build), so no
# checkout you work in is touched; DISNODO_SOURCE clones another repository. Linux only; it builds
# for this machine's architecture. A running Disnodo keeps its version until relaunched.

# Everything runs from a function: the checkout below can rewrite this file while it runs.
main() {
  set -eu
  home=$HOME/.local/share/disnodo
  src=${DISNODO_BUILD_DIR:-$home/build}
  versions=$home/versions
  mkdir -p "$versions" "$(dirname "$src")"
  exec 9>"$src.lock"
  if ! flock -n 9; then
    echo "Another Disnodo update is running."
    return 1
  fi

  if [ ! -d "$src/.git" ]; then
    git clone -q "${DISNODO_SOURCE:-https://github.com/vale-c/disnodo.git}" "$src"
  fi
  git -C "$src" fetch -q origin master
  commit=$(git -C "$src" rev-parse --short=7 origin/master)
  git -C "$src" checkout -q -f --detach origin/master
  if [ -x "$versions/$commit/disnodo" ]; then
    echo "Disnodo $commit, the latest master, is already installed."
  else
    echo "Building Disnodo $commit…"
    (
      cd "$src"
      pnpm install --frozen-lockfile
      rm -rf release
      pnpm electron-vite build
      pnpm electron-builder --linux --dir --publish never
    )
    rm -rf "$versions/$commit.new"
    cp -a "$src"/release/linux-*unpacked "$versions/$commit.new"
    mv "$versions/$commit.new" "$versions/$commit"
    rm -rf "$src/release"
  fi
  # A new link renamed into place, so the launcher never finds none.
  ln -sfn "versions/$commit" "$home/current.new"
  mv -T "$home/current.new" "$home/current"

  icons=$HOME/.local/share/icons/hicolor/scalable/apps
  apps=$HOME/.local/share/applications
  mkdir -p "$icons" "$apps"
  cp "$src/assets/brand/app-icon.svg" "$icons/disnodo.svg"
  cat >"$apps/disnodo.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Disnodo
Comment=Agentic development environment
Exec=$home/current/disnodo %U
Icon=disnodo
Terminal=false
Categories=Development;IDE;
StartupWMClass=Disnodo
EOF

  for version in "$versions"/*; do
    [ "$version" = "$versions/$commit" ] && continue
    # Kept while a process runs from it: a session runtime outlives the app that started it.
    # /proc shows resolved paths, so the folder's is compared, in case a parent is a symlink.
    real=$(cd "$version" && pwd -P)
    if ! ls -l /proc/[0-9]*/exe 2>/dev/null | grep -qF -- "$real/"; then
      rm -rf "$version"
    fi
  done
  echo "Installed Disnodo $commit."
}

main "$@"
exit

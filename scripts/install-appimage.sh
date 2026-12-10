#!/bin/sh
# Builds Disnodo's AppImage from the latest master and installs it as ~/Applications/Disnodo.AppImage,
# the file the desktop launcher opens. It does nothing when that commit is already installed, and one
# update runs at a time. The installed build is replaced only once the new one is built, in a single
# rename, so a failed build leaves it as it was. A running Disnodo keeps its build until relaunched.
#
# It builds in a clone of its own (DISNODO_BUILD_DIR, by default ~/.local/share/disnodo/build), so no
# checkout you work in is touched. Linux only; it builds for this machine's architecture.

# Everything runs from a function: the checkout below can rewrite this file while it runs.
main() {
  set -eu
  src=${DISNODO_BUILD_DIR:-$HOME/.local/share/disnodo/build}
  dest=$HOME/Applications/Disnodo.AppImage

  mkdir -p "$(dirname "$src")" "$(dirname "$dest")"
  exec 9>"$src.lock"
  if ! flock -n 9; then
    echo "Another Disnodo update is running."
    return 1
  fi
  trap 'rm -f "$dest.new"' EXIT

  if [ ! -d "$src/.git" ]; then
    git clone -q https://github.com/vale-c/disnodo.git "$src"
  fi
  git -C "$src" fetch -q origin master
  commit=$(git -C "$src" rev-parse --short=7 origin/master)
  if [ -x "$dest" ] && [ "$(cat "$dest.commit" 2>/dev/null)" = "$commit" ]; then
    echo "Disnodo $commit, the latest master, is already installed."
    return 0
  fi

  echo "Building Disnodo $commit…"
  git -C "$src" checkout -q -f --detach origin/master
  cd "$src"
  pnpm install --frozen-lockfile
  rm -rf release
  pnpm electron-vite build
  pnpm electron-builder --linux AppImage --publish never

  # A new file renamed into place: a Disnodo running from the old one keeps it.
  cp release/*.AppImage "$dest.new"
  chmod 755 "$dest.new"
  mv -f "$dest.new" "$dest"
  echo "$commit" >"$dest.commit"
  rm -rf release
  echo "Installed Disnodo $commit as $dest."
}

main "$@"
exit

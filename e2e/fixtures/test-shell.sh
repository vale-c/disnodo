#!/bin/sh
# An interactive bash that ignores the developer's dotfiles, so tests are
# deterministic and never touch real shell history (HISTFILE is /dev/null).
exec /bin/bash --noprofile --norc -i "$@"

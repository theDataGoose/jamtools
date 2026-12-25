#!/bin/zsh
cd "$(dirname "$0")" || exit 1
exec python3 serve.py --bind 127.0.0.1 --open

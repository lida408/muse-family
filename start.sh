#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -x ".venv/bin/python" ]; then
  echo "[MuseHub] 初始化 Python 隔离环境..."
  uv venv .venv --python 3.12
  uv pip install --python .venv/bin/python 'muse-cli>=0.3.34' 'curl-cffi>=0.17'
fi

PORT="${MUSEHUB_PORT:-4321}"
echo "[MuseHub] 启动本地控制台 http://127.0.0.1:${PORT}"
exec node server/index.mjs

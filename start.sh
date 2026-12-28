#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

PY_DEPS=('muse-cli>=0.3.34,<0.5.0' 'curl-cffi>=0.17' 'pyyaml>=6.0')

if [ ! -x ".venv/bin/python" ]; then
  echo "[MuseFamily] Bootstrapping isolated Python sidecar (.venv)..."
  if command -v uv >/dev/null 2>&1; then
    uv venv .venv --python 3.12 || uv venv .venv
    uv pip install --python .venv/bin/python "${PY_DEPS[@]}"
  else
    python3 -m venv .venv
    .venv/bin/pip install --upgrade pip >/dev/null 2>&1 || true
    .venv/bin/pip install 'muse-cli>=0.3.34,<0.5.0' 'curl-cffi>=0.17' 'pyyaml>=6.0'
  fi
elif ! .venv/bin/python -c "import yaml, curl_cffi, muse_cli" >/dev/null 2>&1; then
  echo "[MuseFamily] Syncing Python sidecar dependencies..."
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python .venv/bin/python "${PY_DEPS[@]}"
  else
    .venv/bin/pip install 'muse-cli>=0.3.34,<0.5.0' 'curl-cffi>=0.17' 'pyyaml>=6.0'
  fi
fi

PORT="${MUSEHUB_PORT:-4321}"
echo "[MuseFamily] Starting local multi-agent studio at http://127.0.0.1:${PORT}"
exec node server/index.mjs

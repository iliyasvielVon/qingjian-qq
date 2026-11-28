#!/usr/bin/env bash
set -euo pipefail
umask 077
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"

case "${1:-}" in
  --help|-h) printf '%s\n' '用法：bash scripts/setup.sh [--existing-gateway]' \
      '默认在本机 Docker 中构建 OpenQQ 并自动安装腾讯 Linux QQ。' \
      '--existing-gateway 仅安装青笺网页所需的 Python 环境。'; exit 0 ;;
  '') mode=managed ;;
  --existing-gateway) mode=existing ;;
  *) fail "未知选项：$1" ;;
esac
(( $# <= 1 )) || fail '参数过多，参见 --help。'
[[ $(uname -s) == Linux ]] || fail '环境配置脚本用于 Linux。'
if [[ $mode == managed ]]; then
    case $(uname -m) in x86_64|aarch64|arm64) ;; *) fail '托管 QQ 环境需要 amd64 或 arm64 的 Linux。';; esac
fi
PYTHON=${QINGJIAN_PYTHON:-python3}

# On Debian and Ubuntu use distribution packages for host dependencies.
if command -v apt-get >/dev/null && command -v dpkg-query >/dev/null; then
    packages=(ca-certificates)
    [[ $PYTHON != python3 ]] || packages+=(python3 python3-venv)
    if [[ $mode == managed ]]; then
        packages+=(git)
        command -v docker >/dev/null || packages+=(docker.io)
    fi
    missing=()
    for package in "${packages[@]}"; do
        [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || :) == installed ]] ||
            missing+=("$package")
    done
    if (( ${#missing[@]} > 0 )); then
        admin=()
        if (( EUID != 0 )); then
            command -v sudo >/dev/null || fail '安装系统包需要 sudo。'
            admin=(sudo)
        fi
        "${admin[@]}" apt-get update
        "${admin[@]}" apt-get install -y --no-install-recommends "${missing[@]}"
    fi
fi
command -v "$PYTHON" >/dev/null || fail '需要 Python 3.11 或更高版本。'
"$PYTHON" -c 'import sys; sys.exit(sys.version_info < (3, 11))' ||
    fail '需要 Python 3.11+；可设置 QINGJIAN_PYTHON 指向已安装的解释器。'
mkdir -p -- "$PRIVATE_DATA" "$CONFIG_DIR"
chmod 700 -- "$PRIVATE_DATA" "$CONFIG_DIR"
"$PYTHON" -m venv "$VENV"
"$VENV/bin/python" -m pip --disable-pip-version-check install -r "$PROJECT_DIR/requirements.txt"

if [[ $mode == managed ]]; then
    command -v git >/dev/null || fail '需要 git 下载指定版本的上游构建文件。'
    if [[ -z ${DOCKER_HOST:-} && -d /run/systemd/system ]] &&
       command -v systemctl >/dev/null && ! systemctl is-active --quiet docker &&
       ! docker info >/dev/null 2>&1; then
        if (( EUID == 0 )); then systemctl start docker; else sudo systemctl start docker; fi
    fi
    select_docker
    revision=$("${DOCKER[@]}" image inspect --format '{{index .Config.Labels "org.qingjian.openqq-revision"}}' "$GATEWAY_IMAGE" 2>/dev/null || :)
    if [[ $revision != "$OPENQQ_COMMIT" ]]; then
        build_dir=$(mktemp -d -- "$PRIVATE_DATA/openqq-build.XXXXXXXX")
        trap 'rm -rf -- "$build_dir"' EXIT
        git -C "$build_dir" init -q
        git -C "$build_dir" fetch -q --depth=1 https://github.com/feijx3/OpenQQ.git refs/tags/v0.5.0
        git -C "$build_dir" checkout -q --detach FETCH_HEAD
        [[ $(git -C "$build_dir" rev-parse HEAD) == "$OPENQQ_COMMIT" ]] ||
            fail '上游标签内容与固定提交不符，未开始构建。'
        # The upstream Dockerfile downloads Linux QQ from Tencent into the image.
        "${DOCKER[@]}" build --label "org.qingjian.openqq-revision=$OPENQQ_COMMIT" \
            --tag "$GATEWAY_IMAGE" "$build_dir"
    fi
    "$VENV/bin/python" - "$CONFIG_DIR" <<'PY'
import json
import os
from pathlib import Path
import secrets
import string
import sys

config = Path(sys.argv[1])

def secret(name, generate):
    path = config / name
    # Atomic exclusive creation preserves working credentials on reinstall.
    if not path.exists():
        temp = config / (name + "." + secrets.token_hex(8))
        try:
            with temp.open("x", encoding="ascii") as fp:
                fp.write(generate() + "\n")
            try:
                os.link(temp, path)
            except FileExistsError:
                pass
        finally:
            temp.unlink(missing_ok=True)
    return path.read_text(encoding="ascii").strip()

token = secret("onebot.token", lambda: secrets.token_hex(32))
alphabet = string.ascii_letters + string.digits + "-_"
secret("vnc.password", lambda: "".join(secrets.choice(alphabet) for _ in range(8)))
if not 16 <= len(token) <= 256 or any(not 33 <= ord(c) <= 126 for c in token):
    sys.exit("托管网关需要 16 到 256 位非空格 ASCII 令牌，请检查本机 onebot.token。")
gateway = {
    "version": 1, "qqRoot": "/opt/QQ", "webPort": 17860, "accessToken": token,
    "ws": {"enabled": True, "host": "0.0.0.0", "port": 3001}, "reverseWs": [],
    "reportSelfMessage": True,
}
temp = config / ("openqq.json." + secrets.token_hex(8))
try:
    with temp.open("x", encoding="utf-8") as fp:
        json.dump(gateway, fp)
        fp.write("\n")
    # Keep an existing bind mount attached to unchanged credentials on reinstall.
    dest = config / "openqq.json"
    if not dest.exists() or json.loads(dest.read_text(encoding="utf-8")) != gateway:
        os.replace(temp, dest)
finally:
    temp.unlink(missing_ok=True)
PY
    mkdir -p -- "$PRIVATE_DATA/gateway/data" "$PRIVATE_DATA/gateway/qq"
fi
partial=$(mktemp -- "$CONFIG_DIR/mode.XXXXXXXX")
printf '%s\n' "$mode" >"$partial"
mv -f -- "$partial" "$CONFIG_DIR/mode"
printf '青笺环境已配置。运行 bash scripts/start.sh 即可启动。\n'

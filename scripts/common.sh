#!/usr/bin/env bash
# Shared paths for the Linux installer and launcher; runtime data lives outside Git.
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
PROJECT_DIR=$(cd -- "$SCRIPT_DIR/.." && pwd -P)
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/qingjian-qq"
PRIVATE_DATA="${XDG_DATA_HOME:-$HOME/.local/share}/qingjian-qq"
VENV="$PRIVATE_DATA/venv"
OPENQQ_COMMIT=3f31bcd0d407552b9eebb4dc51315afb0e731943
GATEWAY_IMAGE="qingjian/openqq:${OPENQQ_COMMIT:0:12}"
GATEWAY_NAME="qingjian-qq-openqq-$(id -u)"
OWNER_LABEL=org.qingjian.local-config

fail() { printf '青笺：%s\n' "$*" >&2; exit 1; }

# No automatic enrollment in the privileged docker group.
select_docker() {
    local endpoint
    command -v docker >/dev/null || fail "请先运行 bash scripts/setup.sh 安装 Docker。"
    if [[ -n ${DOCKER_HOST:-} ]]; then
        endpoint=$DOCKER_HOST
    else
        endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null) ||
            fail "读取 Docker context 失败。"
    fi
    [[ $endpoint == unix:///* ]] || fail "请使用连接本机 Unix socket 的 Docker context。"
    DOCKER=(docker --host "$endpoint")
    if ! "${DOCKER[@]}" info >/dev/null 2>&1; then
        [[ $EUID != 0 ]] && command -v sudo >/dev/null ||
            fail "无法连接本机 Docker 服务，请检查 Docker 是否已启动。"
        DOCKER=(sudo docker --host "$endpoint")
        "${DOCKER[@]}" info >/dev/null || fail "本机 Docker 服务不可用。"
    fi
}

#!/usr/bin/env bash
set -euo pipefail
umask 077
source "$(dirname -- "${BASH_SOURCE[0]}")/common.sh"
case "${1:-}" in
    --help|-h) printf '%s\n' '用法：bash scripts/start.sh [--login | --stop-gateway]' \
        '默认启动网关并在前台运行青笺。--login 显示本机扫码地址；--stop-gateway 停止托管网关。'; exit 0 ;;
    ''|--login|--stop-gateway) ;;
    *) fail "未知选项：$1" ;;
esac
(( $# <= 1 )) || fail '参数过多，参见 --help。'
[[ -r $CONFIG_DIR/mode && -x $VENV/bin/python ]] || fail '请先运行 bash scripts/setup.sh。'
mode=$(<"$CONFIG_DIR/mode")
if [[ $mode == managed ]]; then
    select_docker
    # Per-install ownership prevents adopting or stopping another user's container.
    if "${DOCKER[@]}" container inspect "$GATEWAY_NAME" >/dev/null 2>&1; then
        owner=$("${DOCKER[@]}" inspect --format '{{index .Config.Labels "org.qingjian.local-config"}}' "$GATEWAY_NAME")
        [[ $owner == "$CONFIG_DIR" ]] || fail "容器名 $GATEWAY_NAME 已被其他环境占用。"
        exists=true
    else
        exists=false
    fi
    if [[ ${1:-} == --stop-gateway ]]; then
        if [[ $exists == true ]]; then "${DOCKER[@]}" stop "$GATEWAY_NAME" >/dev/null; fi
        exit 0
    fi
    if [[ $exists == true ]]; then
        "${DOCKER[@]}" start "$GATEWAY_NAME" >/dev/null
    else
        # Feed credentials through stdin, including when Docker requires sudo.
        printf 'OPENQQ_VNC_PASSWORD=%s\n' "$(<"$CONFIG_DIR/vnc.password")" |
            "${DOCKER[@]}" run --detach --name "$GATEWAY_NAME" \
                --label "$OWNER_LABEL=$CONFIG_DIR" --restart unless-stopped --shm-size=512m \
                --publish 127.0.0.1:3001:3001 --publish 127.0.0.1:6080:6080 \
                --env-file /dev/stdin --env OPENQQ_VNC=1 --env OPENQQ_WEB_HOST=127.0.0.1 \
                --volume "$CONFIG_DIR/openqq.json:/app/config/openqq.json:ro" \
                --volume "$PRIVATE_DATA/gateway/data:/app/data" \
                --volume "$PRIVATE_DATA/gateway/qq:/root/.config/QQ" \
                "$GATEWAY_IMAGE" >/dev/null
    fi
    if [[ ${1:-} == --login ]]; then
        "$VENV/bin/python" - <<'PY'
import sys
import time
from urllib.error import URLError
from urllib.request import build_opener, ProxyHandler

local = build_opener(ProxyHandler({}))
deadline = time.monotonic() + 30
while time.monotonic() < deadline:
    try:
        with local.open("http://127.0.0.1:6080/vnc.html", timeout=2) as response:
            if response.status == 200:
                break
    except (OSError, URLError):
        pass
    time.sleep(0.4)
else:
    sys.exit("QQ 登录窗口尚未就绪，请检查本机 Docker 容器状态，再运行 --login。")
PY
        # The fragment stays in the local browser; it isn't sent as an HTTP query.
        printf 'QQ 登录窗口（仅给自己打开）：\nhttp://127.0.0.1:6080/vnc.html#autoconnect=true&password=%s\n' \
            "$(<"$CONFIG_DIR/vnc.password")"
        exit 0
    fi
    export ONEBOT_WS_URL=ws://127.0.0.1:3001/
    export ONEBOT_TOKEN_FILE="$CONFIG_DIR/onebot.token"
    unset ONEBOT_ACCESS_TOKEN
    printf '首次使用请在另一终端运行 bash scripts/start.sh --login，在官方 QQ 窗口扫码。\n'
elif [[ $mode == existing ]]; then
    [[ $# == 0 ]] || fail '已有网关模式请在该网关自己的登录界面和服务管理器中操作。'
else
    fail '无法识别本机安装模式，请重新运行环境配置脚本。'
fi
printf '青笺：http://127.0.0.1:%s/\n' "${QINGJIAN_PORT:-17868}"
exec "$VENV/bin/python" "$PROJECT_DIR/server.py"

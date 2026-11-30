# 青笺 Qingjian

青笺是一套自托管的个人 QQ 网页聊天界面。浏览器连接青笺，青笺通过本机的 OneBot v11 网关收发消息。可以在 Linux 桌面使用，也可以在 Windows 浏览器里通过 SSH 隧道访问自己的 Linux 主机。

## 聊天与群舞台

- 浏览好友与群聊列表、搜索会话、读最近消息，从输入栏发送文字、QQ 表情、图片、语音、视频和文件。
- 消息中的图片可以放大，视频可以直接播放，合并转发可以展开阅读。历史附件是否还能取得，取决于 QQ 与网关返回的资源。
- 在群聊标题旁开启「舞台模式」，为自己的群设置背景、为成员上传立绘。发言人姓名和台词随消息切换，可用记录画板回看上下文。首次启动提供空白演示会话，可以先试用界面。
- 拖动视频进度条时，支持分段读取的网关只传输所需片段；只提供整段视频的网关仍可播放。
- 在群舞台点击当前立绘的头部可以给该成员发送 QQ 戳一戳。收到网关成功回执后，角色会做出动作；回执到达前切换发言人，也不会戳到新角色。
- 在舞台右上角打开群聊菜单，选择「切换到像素风」。放学后和雨夜两种活动室均由程序绘制，最近 5 分钟里发过言的成员会出现。账号与群聊分别记住上次使用的模式和场景。
- 聊天中点一下视频即可播放，收到新消息时可以继续看。舞台记录板先显示最近 40 条，向上滚动可继续加载更早的记录，合并转发索引覆盖当前已读入的整段历史。
- 项目保留浏览器端的自选立绘模型预览。角色原图、成员绑定与个人聊天存档由使用者自行创建。

## 在 Linux 上开始

推荐 Debian 12 或 Ubuntu 24.04 及更高版本，使用 amd64 或 arm64。需要 Git、可访问软件源和腾讯下载站的网络，以及安装系统包和运行 Docker 的权限。项目使用 Python 3.11 或更高版本。没有桌面环境的服务器也可以使用。

```bash
git clone https://github.com/iliyasvielVon/qingjian-qq.git
cd qingjian-qq
bash scripts/setup.sh
bash scripts/start.sh
```

用普通用户运行这两条脚本。首次配置会按需安装系统依赖、建立独立 Python 环境，并在本机用固定版本的 OpenQQ 构建网关镜像。构建过程从腾讯下载 Linux QQ 并安装到容器内，第一次构建需要等待下载和编译。后续启动只需运行 `bash scripts/start.sh`。

1. 保持启动终端运行，在同一用户的另一个终端进入项目目录，执行 `bash scripts/start.sh --login`。
2. 在浏览器打开终端打印的**完整登录地址**，用手机 QQ 扫描远程桌面中官方 QQ 登录窗口的二维码，完成账号确认。这个地址包含本机登录窗口的访问凭据，请只给自己使用。
3. 打开 [本机青笺](http://127.0.0.1:17868/) 并在连接面板连接网关。登录后即可查看自己的好友和群聊。

按 Ctrl+C 可停止网页服务。要同时停掉后台网关，执行 `bash scripts/start.sh --stop-gateway`。重新运行启动脚本会复用此前的配置与登录状态；QQ 要求重新验证时，可再次打开登录窗口。

## Windows 访问 Linux 服务器

在 Windows PowerShell 中把下例的 `my-qq-server` 换成自己的 SSH 主机别名或 `用户名@服务器地址`，并在使用青笺期间保持这个窗口运行。

```powershell
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:17868:127.0.0.1:17868 -L 127.0.0.1:6080:127.0.0.1:6080 my-qq-server
```

隧道建立后，在 Windows 浏览器中使用上面相同的本机地址及登录地址。网页、OneBot 和登录桌面默认只监听或发布到 Linux 主机的回环地址。

## 已经有 OneBot v11 网关

如果 Linux 主机上已经运行支持正向 WebSocket 的网关，可以仅安装青笺的网页环境。

```bash
bash scripts/setup.sh --existing-gateway
bash scripts/start.sh
```

默认连接 `ws://127.0.0.1:3001/`。如需改用其他本机端口，启动前设置 `ONEBOT_WS_URL`。网关启用鉴权时，把已有令牌放进只有当前用户可读的文本文件，用 `ONEBOT_TOKEN_FILE` 指定它的路径。此模式下在原网关里管理 QQ 登录。

## 配置与数据

| 项目 | 默认值或用途 |
| --- | --- |
| 网页端口 | `17868`，可用 `QINGJIAN_PORT` 修改 |
| 托管网关 | 本机 `3001` 为 OneBot，`6080` 为扫码登录桌面 |
| 配置目录 | `${XDG_CONFIG_HOME:-$HOME/.config}/qingjian-qq`，存放运行模式、网关配置和本机凭据 |
| 数据目录 | `${XDG_DATA_HOME:-$HOME/.local/share}/qingjian-qq`，存放 Python 环境、容器持久化数据和用户素材 |
| 网页服务的素材目录 | 默认使用上述数据目录，可用 `QINGJIAN_DATA_DIR` 单独指定 |
| 外部网关凭据 | `ONEBOT_TOKEN_FILE` 或 `ONEBOT_ACCESS_TOKEN`，由服务端读取 |

安装目录与个人数据相互独立。迁移登录状态或素材时，请仅在自己的设备间转移配置与数据目录。浏览器端设置保存在所用浏览器的站点存储中。

## 许可证

青笺项目代码按 [MIT License](LICENSE) 发布。Linux QQ 由腾讯提供，OpenQQ 和随附的第三方前端库保留各自的许可证。仓库提供从上游安装运行环境的脚本，QQ 安装包、网关镜像和个人数据由使用者在本机获取或生成。[markdown-it 授权](public/vendor/markdown-it-LICENSE.txt) · [其浏览器依赖授权](public/vendor/licenses/README.md) · [Three.js 授权](public/vendor/three-r180/LICENSE) · [Linux QQ 官方下载](https://im.qq.com/linuxqq/index.shtml) · [OpenQQ 项目](https://github.com/feijx3/OpenQQ)

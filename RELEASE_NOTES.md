# v0.2.0

第二个预览版。面向 **Arch Linux + niri 26.04**，在 DSH `0.2.2-rc.5`、Node.js 24+ 上运行。

## 新增

- **安装后无需手动配置 Python。** `pythonCommand` 默认改为 `auto`：依次尝试自管虚拟环境、系统 `python3`，都不可用时自动创建 `~/.local/share/dsh-computer-use-archlinux/venv` 并安装 `python-wayland==1.0.0`，之后复用。
- 新增 `autoProvision`（默认开）、`dataDir`、`pipIndexUrl`（镜像）、`provisionTimeoutMs`。
- 显式指定的 `pythonCommand` 仍按原样使用，不会被静默替换；不可用时报出可操作的错误。
- 自动准备失败时保留真实命令错误，不带着半成品环境继续启动。

## 已验证

- 自动准备在真实环境跑通：全新数据目录 9.4 秒内建好环境并注册 6 个工具，`niri_observe` 返回 `DP-1`、`eDP-1`。
- 二次启动 4.8 秒完成，`venv` 未被改写，未重复安装。
- 编译、类型检查、lint、18 个 TypeScript 测试、5 个 Python 测试通过。
- 实机验收沿用 v0.1.0：两块 125% 缩放屏幕完成截图、聚焦、点击、中文输入和再次观察。

## 已知限制

- 仅支持 niri；其他 Wayland 合成器和 X11 尚未适配。
- 首次启动需要网络；离线环境需自行建环境并指定 `pythonCommand`。
- 拖拽、滚动、AT-SPI 控件动作已实现，但未包含实机验收。
- 平铺窗口常缺位置坐标，窗口级截图可能失败，可改用 `area: output` 或 AT-SPI。
- 未移植上游依赖宿主补丁的 TypeScript-only 模式。

## 升级

```sh
dsh plugin --profile web remove dsh-computer-use-archlinux
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.2.0.tgz
```

安装后重启 DSH。已有配置中显式写死的 `pythonCommand` 会继续生效，可改为 `auto` 以启用自动准备。

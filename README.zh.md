# Arch Linux 上的 DSH Computer Use

[English](README.md) · 简体中文

让 DeepSeek Harness 观察和操作当前 niri 桌面。首版面向 **Arch Linux、niri 26.04、DSH 0.2.2-rc.5、Node.js 24+**，支持截图、窗口聚焦、点击拖拽、键盘输入以及应用提供的 AT-SPI 控件操作。使用支持图像的模型查看截图。实机验收状态见[测试说明](docs/testing.md)。

## 安装

系统需要 `niri`、`grim`、`wtype` 和 Python 3。默认开启 AT-SPI，启动还需要 `python-gobject` 和 `at-spi2-core`。只使用截图和坐标输入时，可在 profile 配置中设 `accessibility: false`。用 Arch 的系统 Python 建立虚拟环境，以便继承系统安装的 GI。

```sh
/usr/bin/python3 -m venv --system-site-packages ~/.local/share/dsh-computer-use-archlinux/venv
~/.local/share/dsh-computer-use-archlinux/venv/bin/python -m pip install 'python-wayland==1.0.0'
dsh plugin --profile web add "$PWD/dsh-computer-use-archlinux-0.1.0.tgz"
```

安装命令从安装包所在目录运行。本地交付的安装包位于 `release/`。从源码构建安装包可执行 `pnpm install --frozen-lockfile` 和 `pnpm pack --pack-destination .`。

## 配置

把下面条目加入 `$DSH_HOME/profiles/web/cordis.patch.yml`，默认的 `DSH_HOME` 是 `~/.dsh`。已有同 ID 的条目时编辑它。将 `pythonCommand` 换成上一步虚拟环境中 Python 的绝对路径。

```yaml
- id: computer-use-archlinux
  config:
    pythonCommand: /home/your-user/.local/share/dsh-computer-use-archlinux/venv/bin/python
    readOnly: true
```

从 niri 会话重启 DSH。初次用 `niri_observe` 确认能列出窗口和显示器，再用 `niri_capture` 取图。应用窗口位置缺失时，可指定 `area: output` 截取它所在的显示器。要操作真实桌面，在配置中设 `readOnly: false`。建议按[实机步骤](docs/testing.md#物理桌面手动验收)先在临时应用中验证。

输入要求使用当前前台窗口的新截图。截图返回的 `snapshotId` 只允许一次输入，坐标以 DSH 返回的图片为准。整屏截图可能包含其他窗口，整屏上的坐标也可以点到它们。AT-SPI 的可用性取决于应用。完整参数见[配置参考](docs/configuration.md)。

关闭输入可改回 `readOnly: true`。卸载组合包可执行 `dsh plugin --profile web remove dsh-computer-use-archlinux`。

## 路线图与署名

先验收 niri 的物理双屏和分数缩放，再逐个扩展到其他 Wayland 合成器和 X11。各后端分别验证截图、窗口定位和输入。发行及市场收录流程见[发布清单](docs/releasing.md)。

本项目移植自 [stevessr/dsh-niri](https://github.com/stevessr/dsh-niri/tree/2fa34ea7b97059b10c115b4a69194d5c53b9d2f2)，保留原 [MIT 许可及署名](LICENSE)。本移植适配 DSH `0.2.2-rc.5` 的工具运行接口、提供 DSH 安装包，并通过 niri 26.04 的 IPC socket 发送窗口动作。

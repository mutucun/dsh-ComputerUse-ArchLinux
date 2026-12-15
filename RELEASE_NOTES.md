# v0.6.0

兼容 DSH `0.3.0-rc.1`。

## 修复

- DSH 0.3.0 把 `engines.dsh` 当作硬性兼容门槛，原先锁死 `0.2.2-rc.5` 的声明会让升级后的 profile 在启动时跳过本插件。现在声明为 `>=0.2.2-rc.5 <0.4.0`，同时放宽 `peerDependencies` 范围。
- `@deepseek-ai/dsh-computer-use/brand` 在 0.3.0 中不再是公开导出。改为从 `ctx.computerUse.register` 的参数类型推导提供方名称，不再依赖内部子路径。

## 验证

- 34 个 TypeScript 测试、5 个 Python 测试、类型检查与 lint 通过（针对 0.2.2-rc.5 的开发依赖）。
- 在 DSH `0.3.0-rc.1` 的隔离 profile 中加载：六个工具注册成功，`niri_observe` 列出 `eDP-1`、`DP-1` 与窗口，`niri_capture`（`area: output`）返回 2048×1280 截图。
- 输入动作未在 0.3.0 上重新实测。

## 升级

```sh
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.6.0.tgz
```

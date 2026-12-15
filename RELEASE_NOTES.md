# v0.6.1

兼容 DSH `0.3.0-rc.1`，并修正预发布版本的范围声明。

## 修复

- `engines.dsh` 与 `peerDependencies` 改为显式分支：`>=0.2.2-rc.5 <0.3.0 || >=0.3.0-rc.1 <0.4.0`。此前写作 `>=0.2.2-rc.5 <0.4.0`，DSH 自己的兼容检查因 `includePrerelease` 能通过，但 pnpm/npm 的默认 semver 会排除 `0.3.0-rc.1`，严格 peer 检查可能报不匹配。

## 验证

- 34 个 TypeScript 测试、5 个 Python 测试、类型检查与 lint 通过。
- 在 DSH `0.3.0-rc.1` 的隔离 profile 中加载：六个工具注册成功，`niri_observe`、`niri_capture` 正常（与 0.6.0 相同的运行代码）。

## 升级

```sh
dsh plugin --profile web add ./dsh-computer-use-archlinux-0.6.1.tgz
```

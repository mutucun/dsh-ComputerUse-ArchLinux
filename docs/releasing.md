# GitHub 发行与市场收录

GitHub 仓库为 `mutucun/dsh-ComputerUse-ArchLinux`，安装包名为 `dsh-computer-use-archlinux`。

1. 完成[物理桌面手动验收](testing.md#物理桌面手动验收)，如实填写 Release 说明中的版本和测试范围。运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:helper` 和 `pnpm pack --pack-destination .`。
2. 创建公开仓库，并在 GitHub 仓库页添加 `dsh-plugin` topic。首个 Release 使用 `v0.1.0`，上传 `dsh-computer-use-archlinux-0.1.0.tgz`。从一个干净的 DSH profile 安装该 Release 附件，并确认包能加载。
3. 仓库创建至少一天后，按贡献指南向 `awesome-dsh-plugin/awesome-dsh-plugin` 提交单文件 `data/plugins/mutucun__dsh-ComputerUse-ArchLinux.yml`。将 [YAML 草稿](market/mutucun__dsh-ComputerUse-ArchLinux.yml) 中固定版本的 `tarball` 地址与实际 Release 附件核对一致。目录描述只声明这一版已交付的 niri 能力。 [收录指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)

后续发行更新安装包版本、DSH 兼容性和验证记录，然后同步市场条目的固定版本链接。GitHub Release 附件是首版计划的分发渠道，npm 发布可另行安排。

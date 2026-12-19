# GitHub 发行与市场收录

GitHub 仓库为 `mutucun/dsh-ComputerUse-ArchLinux`，安装包名为 `dsh-computer-use-archlinux`。

1. 完成适用的[隔离验收](testing.md#隔离验收的复现)和[物理桌面手动验收](testing.md#物理桌面手动验收)，如实填写 Release 说明中的版本和测试范围。运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:helper` 和 `pnpm pack --pack-destination .`。`test:helper` 包含 `helper_test.py`、`foreign_test.py` 与 `portal_test.py`，门户测试需要发行版的 GI/GStreamer/Portal XML 包。
2. 公开仓库与 `dsh-plugin` topic 已就绪（`v0.1.0` 于 2026-12-09 发布）。新版本先改 `package.json` 的 `version`、`RELEASE_NOTES.md` 与[市场条目](market/mutucun__dsh-ComputerUse-ArchLinux.yml)里的固定 `tarball` 链接，再打包、打 tag、上传附件，并从一个干净的 DSH profile 安装该 Release 附件确认可加载。
3. 仓库创建至少一天后，按贡献指南向 `awesome-dsh-plugin/awesome-dsh-plugin` 提交单文件 `data/plugins/mutucun__dsh-ComputerUse-ArchLinux.yml`。将 [YAML 草稿](market/mutucun__dsh-ComputerUse-ArchLinux.yml) 中固定版本的 `tarball` 地址与实际 Release 附件核对一致。目录描述只声明这一版已交付的 niri 能力。 [收录指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)

后续发行更新安装包版本、DSH 兼容性和验证记录，然后同步市场条目的固定版本链接。GitHub Release 附件是首版计划的分发渠道，npm 发布可另行安排。

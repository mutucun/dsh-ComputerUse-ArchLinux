# GitHub 发行与市场收录

GitHub 仓库为 `mutucun/dsh-Linux-Computer-Use`，npm 包名自 v0.10.0 起为 `dsh-linux-computer-use`（旧名 `dsh-computer-use-archlinux` 已停止更新）。

1. 完成适用的[隔离验收](testing.md#隔离验收的复现)和[物理桌面手动验收](testing.md#物理桌面手动验收)，如实填写 Release 说明中的版本和测试范围。运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:helper` 和 `pnpm pack --pack-destination .`。`test:helper` 包含 `helper_test.py`、`foreign_test.py` 与 `portal_test.py`，门户测试需要发行版的 GI/GStreamer/Portal XML 包。
2. 公开仓库与 `dsh-plugin` topic 已就绪。新版本先改 `package.json` 的 `version`、`RELEASE_NOTES.md` 与[市场条目](market/mutucun__dsh-Linux-Computer-Use.yml)里的固定 `url/name/tarball`，再打包、打 tag、上传附件，并从一个干净的 DSH profile 安装该 Release 附件确认可加载。
3. 项目已在 `awesome-dsh-plugin/awesome-dsh-plugin` 收录（`data/plugins/mutucun__dsh-Linux-Computer-Use.yml`）。发版后提 PR 把 `tarball` 更新到新版本，并按需同步 `icon`。仓库重命名后，条目内容使用 `mutucun/dsh-Linux-Computer-Use`，安装包名自 v0.10.0 起为 `dsh-linux-computer-use`。 [收录指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)

后续发行更新安装包版本、DSH 兼容性和验证记录，然后同步市场条目的固定版本链接。推送 `v*` 标签会触发 `.github/workflows/publish.yml`，自动测试并发布到 npm；GitHub Release 附件同时保留。发布步骤通过 `NPM_TOKEN` repository secret（npm granular access token）认证，因此不需要 npm 交互式验证码；配置好 Trusted Publisher 后可删除该 secret 和对应的 `NODE_AUTH_TOKEN` env 行，改回纯 OIDC。

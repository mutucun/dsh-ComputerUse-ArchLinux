# GitHub 发行与市场收录

GitHub 仓库为 `mutucun/dsh-Linux-Computer-Use`，npm 包名自 v0.10.0 起为 `dsh-linux-computer-use`（旧名 `dsh-computer-use-archlinux` 已停止更新）。

1. 完成适用的[隔离验收](testing.md#隔离验收的复现)和[物理桌面手动验收](testing.md#物理桌面手动验收)，如实填写 Release 说明中的版本和测试范围。运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm test:helper` 和 `pnpm pack --pack-destination .`。`test:helper` 包含 `helper_test.py`、`foreign_test.py` 与 `portal_test.py`，门户测试需要发行版的 GI/GStreamer/Portal XML 包。
2. 公开仓库与 `dsh-plugin` topic 已就绪。新版本先改 `package.json` 的 `version`、`RELEASE_NOTES.md` 与[市场条目](market/mutucun__dsh-Linux-Computer-Use.yml)里的固定 `url/name/tarball`，再打包、打 tag、上传附件，并从一个干净的 DSH profile 安装该 Release 附件确认可加载。
3. 项目已在 `awesome-dsh-plugin/awesome-dsh-plugin` 收录（`data/plugins/mutucun__dsh-Linux-Computer-Use.yml`）。发版后提 PR 把 `tarball` 更新到新版本，并按需同步 `icon`。仓库重命名后，条目内容使用 `mutucun/dsh-Linux-Computer-Use`，安装包名自 v0.10.0 起为 `dsh-linux-computer-use`。 [收录指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)

## 使用 npm Trusted Publishing

在 [npm 包设置](https://www.npmjs.com/package/dsh-linux-computer-use/access) 中为 `dsh-linux-computer-use` 配置 GitHub Actions。所有者填 `mutucun`，仓库填 `dsh-Linux-Computer-Use`，工作流文件名填 `publish.yml`，Environment 留空，允许 `npm publish`。保存并刷新页面，核对仓库、文件名和权限。只有维护者本人需要完成这次设备验证。

推送 `v*` 标签会触发 [发布工作流](../.github/workflows/publish.yml)。GitHub 托管的运行器通过 `id-token: write` 获取 OIDC 身份，使用 npm CLI 11.5.1 或更高版本直接发布。工作流不读取 `NPM_TOKEN`。手动运行时保持 `publish=false` 可检查构建和测试，该模式不会验证 npm 发布授权。

下一个新版本发布后，核对工作流结果和 `npm view dsh-linux-computer-use@版本号 version dist.attestations --registry=https://registry.npmjs.org/`。若发布失败，先核对 npm 上的实际版本、受信仓库大小写、工作流名及权限，确认该版本尚未上线后才重跑。保留 GitHub Release 附件，并同步市场条目的固定版本链接。

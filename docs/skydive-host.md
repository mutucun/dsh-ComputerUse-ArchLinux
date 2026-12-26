# Skydive 宿主层集成边界

v0.11.0 的插件提供 Linux 实时桌面 runtime：`computer_session_start`、`computer_session_frame`、`computer_session_action`、`computer_session_stop`，以及单飞 latest-frame 流和背压计数。以下能力需要 DSH 宿主或 client UI 扩展点，插件本身不修改 Agent loop 或 Web UI：

- **语音输入**：宿主语音能力把识别文本传入，随后由宿主或模型调用 `computer_session_action`（例如 `{ kind: 'text', text }`）。
- **连续 Agent loop**：宿主循环在 `computer_session_frame` 返回的 `frameId` 上调用 `computer_session_action`；不要用过期 `frameId`，也不要并发提交同一帧。
- **Web UI 屏幕标注**：client UI 可消费 `computer_session_action` 的返回帧元数据（`sessionId/frameId/snapshotId/width/height/capturedAt`）绘图；实际输入仍走 `computer_session_action`。

插件不暴露语音 API、不自动循环调用模型、不注入 DOM。宿主集成时应保持 session 的 Agent owner 隔离、帧 token 和 TTL。

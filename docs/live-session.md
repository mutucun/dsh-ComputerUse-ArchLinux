# Linux 实时桌面会话

v0.9.0 增加了一个插件级的 Skydive-style runtime。它把桌面截图和动作组织成 Agent-owned session，复用现有 Linux Desktop adapter。

## 工具

```text
computer_session_start(windowId, area)
  -> sessionId, frameId, snapshotId, image

computer_session_frame(sessionId)
  -> newest frameId, snapshotId, image

computer_session_action(sessionId, frameId, actions[])
  -> ordered action results + next frame

computer_session_stop(sessionId)
  -> stop acknowledgement
```

## 不变量

- 每个 session 绑定创建它的 Agent，其他 Agent 的调用会被拒绝。
- 每个动作批次必须提交当前 frameId。旧 frame 会被拒绝，避免模型对过期画面点击。
- 一个批次最多 16 个动作，严格按顺序执行。某一步失败后，后续动作不会执行。
- 每个动作后重新截图并生成新的 frameId。
- 默认会以低频 timer 刷新最新帧，旧帧不会进入动作队列。会话空闲或超过 TTL 后自动释放。
- `computer_session_action` 与旧 `niri_input` 一样受 `readOnly` 和 snapshot 校验保护。

## 持续帧流（v0.11.0）

- 每个 session 使用 `FrameStream` 单飞采集：同一时刻最多一个 capture 在飞，慢 compositor 只会计入 `droppedFrames`，不会堆积过期 tick。
- 动作批次开始时 `pause()` 等当前 capture 结束，批次完成后 `resume()` 并重新调度，避免自动刷新和动作争用同一 snapshotId。
- `computer_session_action` 提交的 `frameId` 必须仍是当前 latest frame；窗口移动或缩放后 snapshot 的 fingerprint 会失效并拒绝旧坐标。
- 会话上限：总 session、每 Agent session、每分钟 start 与 action 批次都有滑动窗口限流。
- 多显示器缩放/旋转走已有 `frameFor` / `mapPoint` 路径：截图像素按 `frame.width / image.width` 映射并已覆盖多个 scale/transform。

## 当前范围

这版实现了 Linux 侧 runtime。它包含持续最新帧、动作批处理、取消和 Agent 隔离，模型仍然通过 DSH 工具循环决定下一步。

## 宿主层能力边界

插件不修改 DSH Agent loop 核心，也不注入 Web UI。以下能力需要宿主扩展点，本版只在 Linux runtime 侧提供接口与文档：

- 语音输入：由宿主语音输入能力提供文字输入，再调用 `computer_session_action`。
- 连续 Agent loop：插件暴露持续 latest frame 与 `frameId`，宿主循环需自己决定何时调用 `computer_session_frame/action`。
- Web UI 屏幕标注：需要宿主 client UI 插件读取 `computer_session_action` 返回的帧元数据并渲染。

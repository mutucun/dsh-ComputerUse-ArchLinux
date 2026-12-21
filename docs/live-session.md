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

## 当前范围

这版实现了 Linux 侧 runtime。它包含持续最新帧、动作批处理、取消和 Agent 隔离，模型仍然通过 DSH 工具循环决定下一步。语音输入、DSH Agent loop 的专用 streaming 模式和 Web UI 屏幕标注属于后续宿主集成工作。

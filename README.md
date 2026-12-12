# dsh-session-log-extract

把 `dsh-session-log-extract` skill 转成 DSH 插件：注册 `session_log_extract` 工具（把 138 行 SKILL 正文换成精简 tool schema，触发时省注入 token），并在设置页提供「会话日志解压」标签页，输入 sessionId + 目标路径即可把指定会话解压为明文 JSONL。

## 功能

- **工具 `session_log_extract`**：`list` / `find` / `dump` / `stats` / `latest` 五个动作，参数化调用，逻辑内置，无需再加载 SKILL.md 正文。
- **设置页标签页**：`设置 → 会话日志解压`，选择或输入 sessionId，指定目标路径，一键解压。
- 解压内核与源 skill 脚本同源：Zstd 多帧扫描、`session.v4.jsonl.zstd`、两种会话目录形态、`frames=` 前缀过滤、尾部 torn 帧忽略。

## 安装

在 DSH 会话里用 `plugin_manager` 安装（target 为本包克隆后的绝对路径）：

```
plugin_manager(action="install_bundle", target="/绝对路径/dsh-session-log-extract")
```

安装会自动在 profile 的 `dsh.profile.bundles` 与 `cordis.patch.yml` 两处登记；重启宿主生效。本包自带 `cordis.patch.yml`，`dsh.bundle.patch` 已指向它。

要求 Node >= 24.9.0，宿主 `@deepseek-ai/dsh` `>=0.2.0-rc.1 <0.3.0-0`。

## 使用示例

工具调用：

```json
{"action":"find","words":"兼容性 调研"}
{"action":"dump","sessionId":"<uuid>","destination":"D:\\logs\\sess.jsonl"}
{"action":"stats","sessionId":"<uuid>"}
```

设置页：打开 `设置 → 会话日志解压`，从下拉框选会话或手动填 id，填保存位置，点「解压并保存」。保存位置可填**文件夹**（自动在其中生成 `<sessionId>.jsonl`）或**完整 .jsonl 文件路径**。

## 配置

无必需配置。会话日志默认从 `~/.dsh/sessions`（或环境变量 `DSH_SESSION_ROOT`）读取，设置页无需关心。工具调用时可选传 `sessionRoot` 参数覆盖（供高级脚本使用）。

## AI 生成声明

本插件由 AI 根据现有 `dsh-session-log-extract` skill 及其脚本移植生成，核心解压逻辑与官方会话格式保持一致。

## 验证

- `npm run check`：4 个 JS 文件 `node --check` 全通过。
- `npm run selfcheck`：21 项结构/契约自检全通过。
- 端到端：在独立实例（端口 3099）验证工具注册、combo 分片语法、三条 HTTP 路由及设置页一键解压（实测产物 325063 字节，首行为 `{"type":"session",...}`）。

## 相关插件

- [dsh-subtodo-trace](https://github.com/JiewiW/dsh-subtodo-trace)：步骤轨迹打点与侧栏呈现，同为 Host Tool + 设置页范式参考实现。

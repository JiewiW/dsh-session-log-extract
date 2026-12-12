// dsh-session-log-extract 共享常量（Host 侧）
export const PLUGIN_ID = "dsh-session-log-extract";

export const TOOL_NAME = "session_log_extract";

// webServer 只读/操作路由，client.js 里有一份镜像（必须保持一致）
export const API = {
  INFO: "/plugins/session-log-extract/info",
  SESSIONS: "/plugins/session-log-extract/sessions",
  EXTRACT: "/plugins/session-log-extract/extract"
};

export const TOOL_DESCRIPTION =
  "从 DSH 会话持久化日志导出对话原文（明文 JSONL），或按对话名定位会话、统计 reasoning/text 块分布。" +
  "动作：list 列出会话；find 按对话名关键词定位（多词 AND，扫 session/title 事件）；" +
  "dump 解压指定 sessionId 到 destination（绝对路径，省略则写到当前目录）；" +
  "stats 统计某会话 reasoning/text 块；latest 解压最近修改的会话。" +
  "已知对话名时先用 find 拿 sessionId，不要按大小/时间猜。";

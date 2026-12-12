/**
 * dsh-session-log-extract — Host 插件入口。
 *
 * 职责：
 *  1) ctx.tools.register("session_log_extract") —— 把 skill 正文固化成精简 tool schema，
 *     模型触发时不再注入 138 行 SKILL.md，省 token；
 *  2) ctx.webServer.register 三条路由 —— 给设置页标签页用（列出会话 / 解压到指定路径 / 读元信息）。
 *  v0.1.1: extractTo 支持 destination 为目录（在其中按 sessionId 生成 .jsonl），修复填目录报 EISDIR。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineTool } from "@deepseek-ai/dsh-tools";

import { PLUGIN_ID, TOOL_NAME, API, TOOL_DESCRIPTION } from "./constants.js";
import {
  projectKeyFromCwd,
  listSessions,
  findSessions,
  statsSession,
  resolveSessionFile,
  latestSessionFile,
  decompressSessionFile
} from "./session-log.js";

export const name = PLUGIN_ID;
export const inject = ["webServer", "tools"];

const DEFAULT_SESSION_ROOT = path.join(os.homedir(), ".dsh", "sessions");

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch (error) { reject(error); }
    });
    req.on("error", reject);
  });
}

/** 统一的结果规范值形状（output.schema 的根对象）。 */
function result(action, ok, message, details = {}) {
  return { action, ok: Boolean(ok), message: String(message ?? ""), details };
}

export function apply(ctx, config = {}) {
  const log = (line) => console.warn(`[${PLUGIN_ID}] ${line}`);
  const configuredRoot = typeof config?.sessionRoot === "string" && config.sessionRoot
    ? config.sessionRoot
    : (process.env.DSH_SESSION_ROOT || DEFAULT_SESSION_ROOT);
  const projectKey = projectKeyFromCwd(process.cwd());
  let toolRegistered = false;

  /** 运行时 sessionRoot：工具调用可用 sessionRoot 参数覆盖默认。 */
  function rootOf(explicit) {
    return typeof explicit === "string" && explicit.trim() ? path.resolve(explicit.trim()) : configuredRoot;
  }

  /** 解压到指定路径：destination 可为目录或文件绝对路径；目录则在其中按 sessionId 生成 .jsonl；省略写 cwd。 */
  function extractTo(sessionId, destination, sessionRoot, projectKeyOverride) {
    const file = resolveSessionFile(sessionRoot, sessionId, projectKeyOverride || null);
    if (!file) throw new Error(`会话不存在: ${sessionId}`);
    const { text, warnings } = decompressSessionFile(file);
    let dest = destination ? path.resolve(destination) : path.resolve(process.cwd(), `${sessionId}.jsonl`);
    // 目标已存在且是目录，或看起来是目录（以分隔符结尾）→ 在目录内生成 <sessionId>.jsonl
    let isDir = false;
    try { isDir = fs.existsSync(dest) && fs.statSync(dest).isDirectory(); } catch { /* ignore */ }
    if (!isDir && /[\\/]$/.test(destination || "") && !path.extname(dest)) isDir = true;
    if (isDir) {
      fs.mkdirSync(dest, { recursive: true });
      dest = path.join(dest, `${sessionId}.jsonl`);
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
    }
    fs.writeFileSync(dest, text, "utf8");
    return {
      sessionId,
      sourceFile: file,
      destination: dest,
      bytes: Buffer.byteLength(text, "utf8"),
      chars: text.length,
      warnings
    };
  }

  // ── 1) 工具 ──
  try {
    ctx.tools.register(defineTool({
      name: TOOL_NAME,
      description: TOOL_DESCRIPTION,
      parameters: {
        action: {
          type: "string",
          required: true,
          description: "动作：list / find / dump / stats / latest（见 description）"
        },
        sessionId: {
          type: "string",
          description: "dump / stats 必填：会话 id（可从 list 或 find 拿到）"
        },
        words: {
          type: "string",
          description: "find 必填：对话名关键词，多个词用空格分隔，多词为 AND"
        },
        destination: {
          type: "string",
          description: "dump 可选：输出路径。可传文件夹（在其中生成 <sessionId>.jsonl）或完整 .jsonl 文件路径；省略则写到当前工作目录"
        },
        inProject: {
          type: "boolean",
          description: "find/list 可选：限定当前项目段（默认扫全部项目）"
        },
        sessionRoot: {
          type: "string",
          description: "可选：覆盖会话根目录（默认 ~/.dsh/sessions 或 DSH_SESSION_ROOT）"
        }
      },
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            action: { type: "string", required: true },
            ok: { type: "boolean", required: true },
            message: { type: "string", required: true },
            details: { type: "object", additionalProperties: true }
          }
        },
        render: (_args, value) => [{
          type: "text",
          text: value?.message || JSON.stringify(value)
        }]
      },
      execute(args, _exec) {
        const action = String(args?.action ?? "").trim().toLowerCase();
        const sRoot = rootOf(args?.sessionRoot);
        const pk = args?.inProject ? projectKey : null;

        if (action === "list") {
          const data = listSessions(sRoot);
          const lines = data.projects.map((p) =>
            `[${p.project}]\n` + p.sessions.map((s) =>
              `  ${s.id}  ${s.mtime}  ${s.size ? (s.size / 1024).toFixed(1) + "KB" : "(no zstd)"}`
            ).join("\n")
          );
          return result("list", !data.error, data.error || `共 ${data.total} 个会话（每项目显示最近 12 个）`, {
            ...data,
            text: lines.join("\n\n")
          });
        }

        if (action === "find") {
          const words = String(args?.words ?? "").split(/\s+/).filter(Boolean);
          if (!words.length) return result("find", false, "find 需要至少一个关键词（words）");
          const data = findSessions(sRoot, words, pk);
          const lines = data.hits.map((h) =>
            `[${h.project}] ${h.id}  ${h.mtime}\n` + h.titles.map((t) =>
              `  ${h.matched.includes(t) ? "✔" : " "} ${t}`
            ).join("\n")
          );
          return result("find", true,
            `扫描 ${data.scanned} 个会话，命中 ${data.hits.length} 个（多词 AND）`,
            { ...data, text: lines.join("\n\n") });
        }

        if (action === "dump" || action === "latest") {
          let sessionId = String(args?.sessionId ?? "").trim();
          if (action === "latest") {
            const file = latestSessionFile(sRoot, pk);
            if (!file) return result("latest", false, "未找到任何会话文件");
            sessionId = path.basename(path.dirname(file)).replace(/^session-/, "");
          }
          if (!sessionId) return result(action, false, `${action} 需要 sessionId`);
          try {
            const details = extractTo(sessionId, args?.destination, sRoot, pk);
            return result(action, true,
              `解压 ${sessionId} → ${details.destination}（${details.chars} 字符）`, details);
          } catch (error) {
            return result(action, false, String(error?.message ?? error));
          }
        }

        if (action === "stats") {
          const sessionId = String(args?.sessionId ?? "").trim();
          if (!sessionId) return result("stats", false, "stats 需要 sessionId");
          const file = resolveSessionFile(sRoot, sessionId, pk);
          if (!file) return result("stats", false, `会话不存在: ${sessionId}`);
          const { text } = decompressSessionFile(file);
          const stats = statsSession(text);
          return result("stats", true,
            `assistant/message ${stats.total} 条；仅 text 无 reasoning ${stats.textOnly} 条 (${stats.textOnlyPercent}%)`,
            { sessionId, sourceFile: file, ...stats });
        }

        return result(action, false, `未知动作: ${action}（可用：list/find/dump/stats/latest）`);
      },
      presentCall: (args) => ({
        card: "generic",
        title: "会话日志解压",
        kind: "other",
        rawInput: { ...args }
      })
    }));
    toolRegistered = true;
    log(`工具 ${TOOL_NAME} 已注册`);
  } catch (error) {
    log(`工具注册失败: ${error?.message ?? error}`);
  }

  // ── 2) HTTP 路由（设置页 GUI 用） ──
  const webServer = ctx.webServer;
  if (!webServer || typeof webServer.register !== "function") {
    log("webServer 不可用：设置页路由未注册");
    return;
  }

  ctx.effect(() => webServer.register({
    kind: "exact",
    path: API.INFO,
    async handler(req, res) {
      if (req.method !== "GET") { sendJson(res, 405, { ok: false, error: "method not allowed" }); return; }
      sendJson(res, 200, {
        ok: true,
        sessionRoot: configuredRoot,
        projectKey,
        toolRegistered,
        plugin: PLUGIN_ID
      });
    }
  }), "session-log-extract info route");

  ctx.effect(() => webServer.register({
    kind: "exact",
    path: API.SESSIONS,
    async handler(req, res) {
      if (req.method !== "GET") { sendJson(res, 405, { ok: false, error: "method not allowed" }); return; }
      try {
        let params;
        try { params = new URL(req.url ?? "", "http://local"); } catch { params = null; }
        const sessionRoot = rootOf(params?.searchParams.get("sessionRoot"));
        const data = listSessions(sessionRoot, 50);
        sendJson(res, 200, { ok: true, sessionRoot, ...data });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
      }
    }
  }), "session-log-extract sessions route");

  ctx.effect(() => webServer.register({
    kind: "exact",
    path: API.EXTRACT,
    async handler(req, res) {
      if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: "method not allowed" }); return; }
      try {
        const body = await readRequestBody(req);
        const sessionId = String(body?.sessionId ?? "").trim();
        const destination = String(body?.destination ?? "").trim();
        const sessionRoot = rootOf(body?.sessionRoot);
        const projectKeyOverride = body?.inProject ? projectKey : null;
        if (!sessionId) { sendJson(res, 400, { ok: false, error: "缺少 sessionId" }); return; }
        if (!destination) { sendJson(res, 400, { ok: false, error: "缺少 destination（目标绝对路径）" }); return; }
        const details = extractTo(sessionId, destination, sessionRoot, projectKeyOverride);
        sendJson(res, 200, { ok: true, ...details });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: String(error?.message ?? error) });
      }
    }
  }), "session-log-extract extract route");

  log(`已加载：sessionRoot=${configuredRoot}，projectKey=${projectKey}`);
}

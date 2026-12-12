/**
 * 会话日志解压核心：从 extract-session-log.mjs 移植为可复用纯函数。
 * 数据格式与源脚本一致：sessionRoot/<projectKey>/<session-id>/session.v4.jsonl.zstd
 */
import fs from "node:fs";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";

const ZSTD_MAGIC = 0xfd2fb528;

/** 把 cwd 转成 projectKey：{/,\,:} 合并为单个 "-"；其余非安全字符 ~XXXX；两侧补 --。禁止手算，一律用本函数。 */
export function projectKeyFromCwd(cwd) {
  if (!cwd) return null;
  let readable = "";
  let separatorRun = false;
  for (let i = 0; i < cwd.length; i++) {
    const code = cwd.charCodeAt(i);
    const ch = String.fromCharCode(code);
    if (ch === "/" || ch === "\\" || ch === ":") {
      if (!separatorRun) readable += "-";
      separatorRun = true;
    } else if (ch !== "~" && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch;
      separatorRun = false;
    } else {
      readable += "~" + code.toString(16).toUpperCase().padStart(4, "0");
      separatorRun = false;
    }
  }
  return `--${(readable.replace(/^-+/, "") || "root").slice(0, 251)}--`;
}

/** 扫描 zstd frame 边界，返回 { frames, tornStart? }。torn 帧属会话写入中，忽略即可。 */
export function scanZstdFrames(buffer, maxFrames = Number.POSITIVE_INFINITY) {
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) return { frames, tornStart: start };
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) throw new Error(`not Zstandard: bad magic at byte ${offset}`);
    offset += 4;
    if (offset === buffer.length) return { frames, tornStart: start };
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) throw new Error(`corrupt frame: reserved header bit at byte ${offset - 1}`);
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remainingHeaderBytes) return { frames, tornStart: start };
    offset += remainingHeaderBytes;
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start };
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 3;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) throw new Error(`corrupt frame: reserved block type at byte ${offset - 3}`);
      const payloadBytes = blockType === 1 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) return { frames, tornStart: start };
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start };
      offset += 4;
    }
    frames.push({ start, end: offset });
    if (frames.length === maxFrames) return { frames };
  }
  return { frames };
}

/** 解压单个会话文件为明文 JSONL（过滤 frames= 前缀行），返回 { text, tornStart, warnings }。 */
export function decompressSessionFile(file) {
  const buf = fs.readFileSync(file);
  const { frames, tornStart } = scanZstdFrames(buf);
  const warnings = [];
  if (tornStart !== undefined) warnings.push(`WARN tornStart=${tornStart}（尾部不完整帧，忽略）`);
  let plain = "";
  for (const f of frames) {
    try {
      plain += zstdDecompressSync(buf.subarray(f.start, f.end)).toString("utf8");
    } catch (e) {
      warnings.push(`WARN frame failed: ${e.message}`);
    }
  }
  const text = plain.split("\n").filter((l) => !/^frames=/.test(l)).join("\n");
  return { text, tornStart, warnings };
}

/** 枚举全部项目（或指定 projectKey）下的会话文件。 */
export function enumerateSessionFiles(sessionRoot, projectKey) {
  if (!fs.existsSync(sessionRoot)) return [];
  const roots = projectKey
    ? [path.join(sessionRoot, projectKey)]
    : fs.readdirSync(sessionRoot).filter((d) => d.startsWith("--")).map((d) => path.join(sessionRoot, d));
  const out = [];
  for (const dir of roots) {
    if (!fs.existsSync(dir)) continue;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const sessDir = path.join(dir, d.name);
      const z = fs.readdirSync(sessDir).find((f) => f.endsWith(".zstd"));
      if (!z) continue;
      const file = path.join(sessDir, z);
      out.push({ project: path.basename(dir), id: d.name, file, mtime: fs.statSync(file).mtime });
    }
  }
  return out;
}

/** 列出会话（按修改时间倒序，每个项目最多 limit 条）。 */
export function listSessions(sessionRoot, limit = 12) {
  if (!fs.existsSync(sessionRoot)) return { projects: [], total: 0, error: `session root not found: ${sessionRoot}` };
  const projects = [];
  let total = 0;
  for (const proj of fs.readdirSync(sessionRoot, { withFileTypes: true })) {
    if (!proj.isDirectory() || !proj.name.startsWith("--")) continue;
    const dir = path.join(sessionRoot, proj.name);
    const sessions = fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const sessDir = path.join(dir, d.name);
        const z = fs.readdirSync(sessDir).find((f) => f.endsWith(".zstd"));
        const f = z ? path.join(sessDir, z) : null;
        return { id: d.name, file: f, size: f ? fs.statSync(f).size : 0, mtime: f ? fs.statSync(f).mtime : new Date(0) };
      })
      .sort((a, b) => b.mtime - a.mtime);
    total += sessions.length;
    projects.push({
      project: proj.name,
      sessions: sessions.slice(0, limit).map((s) => ({
        id: s.id,
        mtime: s.mtime.toISOString(),
        size: s.size
      }))
    });
  }
  return { projects, total };
}

/**
 * 按对话名找会话：只认 type=="session/title" 事件的 data.title。
 * 多词 AND，大小写不敏感子串。返回结构化命中。
 */
export function findSessions(sessionRoot, words, projectKey) {
  const needles = words.map((w) => String(w).trim().toLowerCase()).filter(Boolean);
  if (!needles.length) throw new Error("find 需要至少一个关键词");
  const hits = [];
  let scanned = 0, untitled = 0, bad = 0;
  for (const s of enumerateSessionFiles(sessionRoot, projectKey)) {
    let plain;
    try { plain = decompressSessionFile(s.file).text; } catch { bad++; continue; }
    const titles = [];
    for (const line of plain.split("\n")) {
      if (!line || line.indexOf("session/title") === -1) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type !== "session/title") continue;
      const title = ev?.data?.title;
      if (typeof title === "string" && title && !titles.includes(title)) titles.push(title);
    }
    scanned++;
    if (!titles.length) { untitled++; continue; }
    const matched = titles.filter((t) => {
      const lower = t.toLowerCase();
      return needles.every((n) => lower.includes(n));
    });
    if (matched.length) hits.push({ project: s.project, id: s.id, mtime: s.mtime.toISOString(), titles, matched });
  }
  hits.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return { scanned, untitled, bad, keywords: needles, hits };
}

/** 统计 assistant/message 的 reasoning/text 块分布。 */
export function statsSession(text) {
  let total = 0, withReasoning = 0, withText = 0, textOnly = 0, reasonChars = 0, textChars = 0, headErr = 0;
  for (const line of text.split("\n")) {
    if (!line) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { headErr++; continue; }
    if (ev.type !== "assistant/message") continue;
    const content = ev?.data?.message?.content;
    if (!Array.isArray(content)) continue;
    total++;
    let r = 0, t = 0;
    for (const b of content) {
      if (!b || typeof b.text !== "string") continue;
      if (b.type === "reasoning") r += b.text.length;
      else if (b.type === "text") t += b.text.length;
    }
    if (r > 0) withReasoning++;
    if (t > 0) withText++;
    if (r === 0 && t > 0) textOnly++;
    reasonChars += r;
    textChars += t;
  }
  return {
    total,
    withReasoning,
    withText,
    textOnly,
    textOnlyPercent: total ? Math.round((textOnly / total) * 100) : 0,
    reasonChars,
    textChars,
    parseErrors: headErr
  };
}

/** 定位会话文件：支持 <uuid> 或 session-<uuid>，可选 projectKey。 */
export function resolveSessionFile(sessionRoot, sessionId, projectKey) {
  const dirs = projectKey
    ? [path.join(sessionRoot, projectKey)]
    : fs.existsSync(sessionRoot)
      ? fs.readdirSync(sessionRoot).filter((d) => d.startsWith("--")).map((d) => path.join(sessionRoot, d))
      : [];
  for (const dir of dirs) {
    for (const candidate of [sessionId, `session-${sessionId}`, `session-${sessionId}`.replace(/^session-session-/, "session-")]) {
      const sessDir = path.join(dir, candidate);
      if (fs.existsSync(sessDir)) {
        const z = fs.readdirSync(sessDir).find((f) => f.endsWith(".zstd"));
        if (z) return path.join(sessDir, z);
      }
    }
  }
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const hit = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.includes(sessionId));
    if (hit.length) {
      const z = fs.readdirSync(path.join(dir, hit[0].name)).find((f) => f.endsWith(".zstd"));
      if (z) return path.join(dir, hit[0].name, z);
    }
  }
  return null;
}

/** 取最近修改的会话文件。 */
export function latestSessionFile(sessionRoot, projectKey) {
  let best = null, bestTime = new Date(0);
  const roots = projectKey
    ? [path.join(sessionRoot, projectKey)]
    : fs.existsSync(sessionRoot)
      ? fs.readdirSync(sessionRoot).filter((d) => d.startsWith("--")).map((d) => path.join(sessionRoot, d))
      : [];
  for (const dir of roots) {
    if (!fs.existsSync(dir)) continue;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const z = fs.readdirSync(path.join(dir, d.name)).find((f) => f.endsWith(".zstd"));
      if (!z) continue;
      const f = path.join(dir, d.name, z);
      const m = fs.statSync(f).mtime;
      if (m > bestTime) { bestTime = m; best = f; }
    }
  }
  return best;
}

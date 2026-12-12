// 最小结构自检：文件存在性 + package.json 关键字段 + client.js 模块壳。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
const ok = [];
function check(cond, label) {
  if (cond) ok.push(label);
  else errors.push(label);
}

const required = [
  "package.json",
  "cordis.patch.yml",
  "lib/index.js",
  "lib/client.js",
  "lib/constants.js",
  "lib/session-log.js",
  "README.md",
  "LICENSE"
];
for (const rel of required) check(fs.existsSync(path.join(root, rel)), `存在 ${rel}`);

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
check(pkg.type === "module", "package.json type=module");
check(pkg.main === "lib/index.js", "package.json main=lib/index.js");
check(pkg.exports && pkg.exports["./client"] === "./lib/client.js", "exports 含 ./client");
check(pkg.dsh?.bundle?.patch === "./cordis.patch.yml", "dsh.bundle.patch 声明");
check(pkg.dsh?.client?.platform === "web", "dsh.client.platform=web");
check(Array.isArray(pkg.files) && pkg.files.includes("lib/"), "files 含 lib/");
check(pkg.peerDependencies?.["@deepseek-ai/dsh"], "声明 dsh peerDependencies");

const client = fs.readFileSync(path.join(root, "lib/client.js"), "utf8");
check(/window\.__ModuleLoader__\.load\s*\(/.test(client), "client.js 有 __ModuleLoader__.load 壳");
check(!/^return\s/m.test(client.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")), "client.js 无顶层裸 return（非 factory 内）");
check(/exports\.apply\s*=/.test(client) && /exports\.inject\s*=/.test(client), "client.js 导出 inject/apply");

const host = fs.readFileSync(path.join(root, "lib/index.js"), "utf8");
check(/ctx\.tools\.register/.test(host), "host 注册工具");
check(/webServer\.register/.test(host), "host 注册 webServer 路由");
check(/export function apply/.test(host), "host 导出 apply");

console.log("selfcheck 通过:", ok.length);
for (const line of ok) console.log("  ✓", line);
if (errors.length) {
  console.error("selfcheck 失败:", errors.length);
  for (const line of errors) console.error("  ✗", line);
  process.exit(1);
}
console.log("全部通过。");

import { createHash } from "node:crypto";
import { lstat, open, readFile, realpath } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { splitFileRefItems, type DeviceChunk, type SessionItem } from "@amo-studio/protocol";
import { DeviceError } from "./transport.js";

const MAX = 20 * 1024 * 1024;
const BLOCK = 384 * 1024;
const types = new Map(Object.entries({
  ".png":"image/png", ".gif":"image/gif", ".jpeg":"image/jpeg", ".jpg":"image/jpeg", ".webp":"image/webp",
  ".html":"text/html", ".htm":"text/html", ".md":"text/markdown", ".markdown":"text/markdown",
}));
const textFiles = /^\.(txt|csv|tsv|json|jsonc|xml|yaml|yml|ts|tsx|js|jsx|mjs|css|scss|rs|kt|java|cs|cpp|cc|c|h|hpp|py|go|lua|shader|proto|sql|toml|diff|patch|log)$/i;
const supported = (name: string) => types.get(extname(name).toLowerCase()) ?? (textFiles.test(extname(name)) ? "text/plain" : null);
const inside = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
};
export function documentRefs(item: SessionItem, root: string) {
  // Only references actually present in the saved item can be requested. Do not expose an arbitrary path parameter.
  const files: { name: string; label: string; index: number; path: string }[] = [];
  const add = (raw: string, label?: string) => {
    if (files.length >= 40 || raw.length > 1024) return;
    let text: string;
    try { text = decodeURIComponent(raw.trim().replace(/^<|>$/g, "").replace(/#.*$/, "").replace(/:\d+(?:-\d+)?$/, "")); }
    catch { return; }
    text = text.replace(/^\/([a-z]:[\\/])/i, "$1");
    if (!text || !supported(text) || /^(?:[\\/]{2}|[a-z][a-z0-9+.-]{1,}:)/i.test(text) || /[\x00-\x1f:]/.test(text.replace(/^[A-Za-z]:[\\/]/,""))) return;
    if (text.split(/[\\/]/).some(part => part.startsWith(".") && part !== "." || /[ .]$/.test(part) && part !== "." || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) return;
    const path = resolve(root, text);
    const name = basename(path);
    if (!inside(root,path) || /(?:credentials?|private[-_]?key|api[-_]?key|passwords?|secret|tokens?|auth\.json|keystore)/i.test(name) || files.some(x=>x.path===path)) return;
    files.push({name, label: label?.trim().slice(0,120) || name, index: files.length, path});
  };
  if (item.type === "agent") {
    const text = item.markdown.slice(0,200000);
    for (const m of text.matchAll(/\[([^\]\n]{0,250})\]\((<[^>\n]{1,1024}>|[^)\n]{1,1024})\)/g)) add(m[2]!, m[1]);
    for (const m of text.matchAll(/\x60([^\x60\n]{1,1024})\x60/g)) add(m[1]!);
  }
  if (item.type === "user" && !item.botLetter && !item.delegationReport && !item.relayFromSessionId) for (const ref of splitFileRefItems(item.text).refs) add(ref.path);
  if (item.type === "tool" && item.status === "completed") for (const f of item.files ?? []) if (f.change !== "delete") add(f.path);
  return files;
}

async function chunk(root:string, path:string, mime:string, offset:number|undefined, expected?:string): Promise<DeviceChunk> {
  const fail = () => new DeviceError("文件不在授权范围内、已更改或超过 20 MB，请在电脑上查看");
  if (!inside(root,path) || relative(root,path).split(sep).some(p=>p.startsWith("."))) throw fail();
  const actualRoot = await realpath(root);
  const actual = await realpath(path);
  // Refuse junctions, symbolic links, hard links and paths whose real parent differs from the granted directory.
  if (!inside(actualRoot,actual) || relative(actualRoot,actual) !== relative(root,path)) throw fail();
  const meta = await lstat(path);
  if (!meta.isFile() || meta.nlink !== 1 || meta.size > MAX || (offset ?? 0) > meta.size) throw fail();
  const fd = await open(path,"r");
  try {
    const now = await fd.stat();
    if (!now.isFile() || now.dev!==meta.dev || now.ino!==meta.ino || now.size!==meta.size || now.nlink!==1) throw fail();
    // Use bounded reads even if an agent is appending to the file concurrently.
    const bytes = Buffer.alloc(now.size);
    let count = 0;
    while (count < bytes.length) {
      const read = await fd.read(bytes, count, bytes.length-count, count);
      if (!read.bytesRead) throw fail();
      count += read.bytesRead;
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if ((offset && !expected) || expected && expected!==sha256) throw fail();
    return {name:basename(path),mime,offset:offset ?? 0,size:bytes.length,sha256,content:offset===undefined?"":bytes.subarray(offset,offset+BLOCK).toString("base64")};
  } finally { await fd.close(); }
}

export async function readDocument(item: SessionItem, root: string, index: number, offset: number, expected?: string) {
  const ref = documentRefs(item,root)[index];
  if (!ref) throw new DeviceError("没有找到这条消息引用的文件");
  try { return await chunk(root,ref.path,supported(ref.name)!,offset,expected); }
  catch { throw new DeviceError("文件不存在、已更改或不在允许的项目目录中，最大支持 20 MB"); }
}

/** An optional signed companion is included only by an explicit preview build. No arbitrary APK/file path can be supplied. */
export async function companion(offset?:number, expected?:string) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../android-companion");
  try {
    const meta = JSON.parse(await readFile(join(root,"android.json"),"utf8"));
    if (!Number.isSafeInteger(meta.versionCode) || !/^\d+\.\d+\.\d+$/.test(meta.versionName) || !/^[a-f0-9]{64}$/.test(meta.sha256) || (expected && meta.sha256!==expected)) throw new Error();
    const result = await chunk(root,join(root,"Studio.apk"),"application/vnd.android.package-archive",offset,meta.sha256);
    return {...result, versionCode:meta.versionCode as number, versionName:meta.versionName as string};
  } catch { throw new DeviceError("电脑端未附带可用的 Android 安装包"); }
}

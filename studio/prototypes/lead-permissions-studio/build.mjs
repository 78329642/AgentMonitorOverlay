// 在 studio 下执行 node prototypes/lead-permissions-studio/build.mjs。只读前端源码，不启动 Host。
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const ui = path.join(root, "packages/ui/src");
const read = file => readFileSync(file, "utf8").replaceAll("\r", "");
const snapshot = JSON.parse(read(path.join(here, "snapshot.json")));
const dest = path.join(here, "../lead-permissions-studio-gemini.html");
const stamp = "<!-- AMO Studio · Gemini · 主控读写权限离线原型 -->";
const preview = process.argv.includes("--check-shell");
const dialog = path.join(ui, "settings/SettingsDialog.tsx");
function between(s, left, right) {
  const i = s.indexOf(left), j = s.indexOf(right, i + left.length);
  assert(i >= 0 && j > i, "请核对 SettingsDialog.tsx 的锚点 " + left + " / " + right);
  return s.slice(i, j);
}

// 复用正式窗口的菜单元数据、搜索、折叠、键盘导航、页头、缩放和正文容器。
// 只在此构建的内存模块里插入新页，去掉所有后端调用与不相关页面的依赖。
function dialogModule() {
  const s = read(dialog);
  const imports = s.split("\n").filter(line => /^import .* from "(react|\.\.\/chat\/icons\.js|\.\.\/lib\/dialogSize\.js|\.\/PageActions\.js)";/.test(line)).join("\n");
  const meta = between(s, "const GROUPS =", "export function SettingsDialog");
  assert(meta.includes('id: "lead-permissions"'));
  const state = between(s, "  const [selectedPage", "  const [dir,") +
    between(s, "  const [actionsSlot", "  useEffect(() => setDir");
  const keys = between(s, "  useEffect(() => {\n    const onKey = ", "  async function saveCommon")
    .replace("      if (e.key", '      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;\n      if (e.key')
    .replace("        onClose();", "        if (showNav) { hideNavigation(); return; }\n        onClose();")
    .replace("        searchInput.current?.focus();", '        if (small.matches) setShowNav(true);\n        requestAnimationFrame(() => { searchInput.current?.focus(); searchInput.current?.select(); });')
    .replace("        searchInput.current?.select();\n", "").replace("[onClose]", "[onClose, showNav]");
  const shell = between(s, "  function open(next:", '                  {page === "network"')
    .replace("    setMessage(null);", "    setShowNav(false);")
    .replace('className="modal settings-modal"', 'className="modal settings-modal" data-nav-open={showNav}')
    .replace('<div className="settings-sidebar">', '<div className="settings-sidebar" id="preview-navigation">')
    .replace('{searching && <span className="settings-pill brand"', '{!searching && <SkinPicker />}\n                {searching && <span className="settings-pill brand"')
    .replace("<VersionDot />", "<IconEnvironment />")
    // 遮罩必须与禁用的正文并列，否则目录展开后无法点击空白处收起。
    .replace('<div className="settings-page" id="settings-page"', '{showNav && <button className="prototype-nav-dismiss" aria-label="收起设置目录" onClick={hideNavigation} />}\n          <div className="settings-page" id="settings-page"')
    .replace(' key={page}>', ' inert={showNav && small.matches}>')
    .replace('<div className="settings-page-titles">', '<button type="button" className="settings-close prototype-nav-open" aria-controls="preview-navigation" aria-label="展开设置目录" onClick={() => setShowNav(true)}><IconPlan /></button><div className="settings-page-titles">')
    .replace('{activeGroup.label}</span>', '{activeGroup.label}</span>')
    .replace('{activeGroup && <span className="settings-page-crumb" aria-hidden="true">{activeGroup.label}</span>}', '<span className="settings-page-crumb">{activeGroup?.label ?? "设置"}<span className="prototype-caption" title="项目、机器人和接单信息为本机快照。所有权限只在本页模拟，刷新后还原。">离线原型</span></span>')
    .replace('value={actionsSlot}', 'value={page === "lead-permissions" ? actionsSlot : null}')
    .replace('data-layout={layout}', 'data-layout={page === "lead-permissions" ? layout : "wide"}')
    .replace('                  {page ? INTROS[page] && <p className="settings-page-intro">{INTROS[page]}</p> : (', '                  {!page && (');
  const end = between(s, "                  {page === \"maintenance\" && <MaintenancePage", "const PET_SUBS").split("\n").slice(1).join("\n");
  return [
    imports,
    'import { useLayoutEffect } from "react";',
    'import { SkinPicker, SnapshotPage, LivePreview } from "/prototypes/lead-permissions-studio/PreviewParts.tsx";',
    'const small = matchMedia("(max-width: 700px)");',
    meta,
    'export function SettingsDialog({onClose}) {',
    '  const startPage = "lead-permissions";',
    '  const [showNav,setShowNav] = useState(false);',
    '  function hideNavigation(){ setShowNav(false); requestAnimationFrame(()=>document.querySelector(".prototype-nav-open")?.focus({preventScroll:true})); }',
    state,
    '  useLayoutEffect(()=>{ const scroller=document.querySelector(".settings-page-content"); if(scroller) scroller.scrollTop=0; },[page]);',
    '  useEffect(()=>{ const onSize=()=>setShowNav(false); small.addEventListener("change",onSize); return ()=>small.removeEventListener("change",onSize); },[]);',
    '  useEffect(()=>{ if(showNav) searchInput.current?.focus(); },[showNav]);',
    keys, shell,
    '                  <div className="live-permission-view" hidden={page!=="lead-permissions"}><LivePreview /></div>',
    '                  {page && page!=="lead-permissions" && <SnapshotPage page={page} onReturn={()=>open("lead-permissions",true)} />}',
    end
  ].join("\n");
}

// 原组件用 import.meta.glob 加载全套形象。单文件只嵌入本次快照用到的资源。
function avatarModule(src) {
  const urls = {};
  for (const b of snapshot.bots) {
    const id = /^mascot:([A-Za-z0-9_-]+)$/.exec(b.avatar || "")?.[1];
    if (!id) continue;
    const rel = ["svg", "webp"].map(ext => "./mascots/" + id + "." + ext).find(name => existsSync(path.join(ui,"bots",name)));
    if (!rel) continue;
    urls[rel] = "data:image/" + (rel.endsWith(".svg")?"svg+xml":"webp") + ";base64," + readFileSync(path.join(ui,"bots",rel)).toString("base64");
  }
  const modified = src.replace(/^const MASCOTS = import\.meta\.glob.*$/m, () => "const MASCOTS = " + JSON.stringify(urls) + ";");
  assert(modified !== src);
  return modified;
}

const result = await build({
  root, configFile: false, envFile: false, logLevel: "error", publicDir: false, base: "./",
  plugins: [{
    name: "amo-offline-settings", enforce: "pre",
    load(id) {
      const name=id.replaceAll("\\","/");
      if (name.endsWith("/settings/SettingsDialog.tsx")) return dialogModule();
      if (name.endsWith("/bots/BotAvatar.tsx")) return avatarModule(read(id));
      if (name.endsWith("/lib/stored.ts")) return 'const values=new Map();export function readStored(k){return values.get(k)??null} export const readStoredJson=readStored; export function writeStored(k,v){values.set(k,v)} export const writeStoredJson=writeStored;';
      if (preview && name.endsWith("/lead-permissions-studio/PermissionPage.tsx")) return "export function PermissionPage(){return null}";
    },
    resolveId(id) {
      if (preview && id === "./PermissionPage.tsx") return path.join(here,"PermissionPage.tsx");
    }
  }, react()],
  build: { write:false, target:"es2022", assetsInlineLimit:1000000, cssCodeSplit:false, minify:true,
    rolldownOptions: { input:path.join(here, "main.tsx"), output:{format:"iife",codeSplitting:false} } }
});
const files = result.output;
const js = files.filter(f=>f.type==="chunk");
const styles = files.filter(f=>f.fileName.endsWith(".css")).map(f=>f.source).join("\n");
assert.equal(js.length,1,"应只有一个内联脚本");
assert(styles && !files.some(f=>f.type==="asset"&&!f.fileName.endsWith(".css")),"存在未嵌入资源");
const notices = ["node_modules/react/LICENSE","node_modules/react-dom/LICENSE","node_modules/scheduler/LICENSE","packages/ui/src/bots/mascots/LICENSE","node_modules/lucide-react/LICENSE"]
  .map(f=>path.join(root,f)).filter(f=>existsSync(f)).map(read).join("\n");
const html = [
  "<!doctype html>", stamp,
  '<html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>主控读写权限 · AMO Studio 设置（离线原型）</title>',
  '<style>', styles, '</style></head>',
  '<body class="studio-workbench"><div id="root"></div>',
  '<script>',js[0].code.replace(/<\/script/gi,"<\\/script"),'</script>',
  '<!--\n'+notices.replaceAll("-->","-- >")+'\n-->',"</body></html>\n"
].join("\n");
const report={length:Buffer.byteLength(html),projects:snapshot.projects.length,bots:snapshot.bots.length};
if (preview) {
  console.log(JSON.stringify(report));
} else {
  if (existsSync(dest)) assert(read(dest).startsWith("<!doctype html>\n"+stamp),"目标文件已变更，未覆盖");
  writeFileSync(dest,html,"utf8");
  console.log("已生成", path.relative(root,dest), JSON.stringify(report));
}

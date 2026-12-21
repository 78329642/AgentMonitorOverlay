import { fork, execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReleaseRequest } from "@amo-studio/protocol";
import { HostError } from "../../core/shared.js";

export type AssetProof = { name:string; size:number; digest:string };
export type Proof = { status: "waiting" | "uploading" | "preview" | "promoting" | "published"; assets?: AssetProof[]; releaseId?:number; url?:string };
export interface OperationState {
  cwd:string; repository:string; branch:string; base:string; request:ReleaseRequest;
  snapshot?:string; sha?:string; pushed?:string; proofs:Record<string, Proof>;
}
const fail = (reason:string) => new HostError("conflict", reason);
const studio = fileURLToPath(new URL("../../../../../", import.meta.url));
const env = { ...process.env, GIT_TERMINAL_PROMPT:"0", GIT_LITERAL_PATHSPECS:"1", GIT_NO_LAZY_FETCH:"1" };
const invoke = promisify(execFile);
function git(cwd:string, ...args:string[]) {
  try { return execFileSync("git", args, { cwd, env, windowsHide:true, encoding:"utf8", timeout:8000, maxBuffer:16*1024*1024, stdio:["ignore","pipe","pipe"] }).trimEnd(); }
  catch { throw fail("无法核对 Git 工作树、分支或文件范围。"); }
}
function origin(cwd:string, push:boolean) {
  const url = git(cwd, "remote","get-url", ...(push?["--push"]:[]), "--all","origin");
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(url);
  if (!match || /\/\.{1,2}$/.test(match[1]!)) throw fail("请核对唯一的 GitHub origin。");
  return match[1]!;
}
export function releaseCheckout(cwd:string, request:ReleaseRequest) {
  if (realpathSync(git(cwd,"rev-parse","--show-toplevel")) !== realpathSync(cwd)) throw fail("请在项目仓库根目录安排协作。");
  const branch = git(cwd,"branch","--show-current"), base = git(cwd,"rev-parse","HEAD");
  if (!branch || !/^[a-f0-9]{40}$/.test(base)) throw fail("需要已检出的本地分支和完整提交。");
  const repository = request.push ? origin(cwd,false) : "";
  if (request.push && repository !== origin(cwd,true)) throw fail("origin 读写仓库不一致。");
  if (request.releases.length && realpathSync(cwd) !== realpathSync(resolve(studio,".."))) throw fail("公开发布仅支持当前源码版 Studio 所在项目。");
  return { cwd, branch, base, repository };
}

function delta(run: OperationState, commit?: string) {
  const names = run.request.paths;
  const patch = git(run.cwd, "diff","--binary","--full-index","--no-ext-diff","--no-textconv","--no-renames",run.base,...(commit?[commit]:[]),"--",...names);
  return patch ? createHash("sha256").update(patch).digest("hex") : "";
}
export function snapshot(run:OperationState) {
  const {base, branch,repository} = releaseCheckout(run.cwd,run.request);
  if (base !== run.base || branch !== run.branch || repository !== run.repository) throw fail("分支、提交或远端已变化，请重新核验。");
  // Pin exact tracked files. A directory or a wildcard must never expand the grant.
  const tracked = git(run.cwd,"ls-files","-z","--",...run.request.paths).split("\0").filter(Boolean);
  if (git(run.cwd,"diff","--cached","--name-only","-z",run.base,"--",...run.request.paths)) throw fail("授权文件中含已有暂存改动，请核对范围。");
  if (tracked.length !== run.request.paths.length || tracked.some(path=>!run.request.paths.includes(path))) throw fail("范围须逐行列出已跟踪文件，不能包含目录或通配符。");
  return delta(run);
}
async function remote(run:OperationState) {
  const ref = "refs/heads/"+run.branch;
  const {stdout} = await invoke("git",["ls-remote","--exit-code","origin",ref],{cwd:run.cwd,env,windowsHide:true,timeout:30000}).catch(()=>{throw fail("无法回读 origin 同名分支。");});
  const [sha,name] = stdout.trim().split(/\s+/);
  if (!sha || name !== ref) throw fail("未找到远端同名分支。");
  return sha;
}

export async function executeGit(run:OperationState, guard:()=>void, save:()=>void) {
  const check = () => {
    guard();
    const now = releaseCheckout(run.cwd, run.request);
    if (now.branch !== run.branch || now.repository !== run.repository) throw fail("分支或 origin 已变化。");
    return now.base;
  };
  if (!run.request.commit || !run.snapshot) throw fail("缺少提交授权或验收差异。");
  const message = "修复发布验证问题\n\nAMO-Operation: " + run.request.operation;
  if (check() === run.base && !run.sha) {
    if (run.request.push && await remote(run) !== run.base) throw fail("远端分支与修复基线不一致。");
    check();
    if (snapshot(run) !== run.snapshot) throw fail("修复验收后文件已变化，请退回重新验收。");
    git(run.cwd,"commit","--only","-m",message,"--",...run.request.paths);
  }
  const sha = check();
  if ((run.sha && sha !== run.sha) || git(run.cwd,"show","-s","--format=%P",sha) !== run.base ||
      git(run.cwd,"show","-s","--format=%B",sha) !== message || delta(run,sha) !== run.snapshot ||
      git(run.cwd,"diff","--name-only","--no-renames","-z",run.base,sha).split("\0").some(p=>p && !run.request.paths.includes(p)))
    throw fail("现有提交与本次验收不一致，请核对提交和实际文件。");
  run.sha = sha;
  save();
  if (!run.request.push) return;
  const before = await remote(run);
  if (check() !== sha || delta(run) !== run.snapshot) throw fail("推送前工作区或提交已变化。");
  if (before === run.base && !run.pushed) {
    await invoke("git",["push","--no-follow-tags","origin",sha+":refs/heads/"+run.branch],{cwd:run.cwd,env,windowsHide:true,timeout:120000})
      .catch(()=>{throw fail("推送回执不明，重试时将先回读远端。");});
  } else if (before !== sha) throw fail("远端提交已变化，已停止推送。");
  if (await remote(run) !== sha || check() !== sha) throw fail("远端同名分支与验收 SHA 不一致。");
  run.pushed = sha;
  save();
}

export async function executeRelease(run:OperationState, guard:()=>void, save:()=>void) {
  const check = () => {
    guard();
    const live = releaseCheckout(run.cwd,run.request);
    if (!run.sha || live.base !== run.sha || run.pushed !== run.sha || live.branch !== run.branch || live.repository !== run.repository || delta(run) !== run.snapshot)
      throw fail("发布依据已变化，请先核对推送、分支和验收结果。");
  };
  check();
  if (await remote(run) !== run.sha) throw fail("远端 SHA 已变化。");
  check();
  await new Promise<void>((done, reject) => {
    const child = fork(resolve(studio,"scripts/release.mjs"),["delegated"],{cwd:studio,windowsHide:true,execArgv:[],stdio:["ignore","ignore","ignore","ipc"],env:{...env,ELECTRON_RUN_AS_NODE:"1"}});
    let error: Error | undefined;
    child.on("message",(msg:{product:string; proof:Proof; error?:string})=>{
      if (msg.error) { error = fail(msg.error); return; }
      try {
        check();
        const entry = run.request.releases.find(p=>p.product===msg.product);
        if (!entry?.publish || (!entry.promote && msg.proof.status==="promoting")) throw fail("该产品未授权本次操作。");
        run.proofs[msg.product] = msg.proof;
        save();
        child.send(true);
      } catch (e) { error = e as Error; if(child.connected) child.send(false); }
    });
    child.once("error",()=>reject(fail("发布工具启动失败。")));
    child.once("exit", code=>{
      if (error || code !== 0 || run.request.releases.some(p=>run.proofs[p.product]?.status !== (p.promote?"published":"preview"))) reject(error ?? fail("发布未完成，请回读发布记录。"));
      else done();
    });
    child.send({repository:run.repository,branch:run.branch,sha:run.sha,notes:run.request.notes,releases:run.request.releases,proofs:run.proofs});
  });
}

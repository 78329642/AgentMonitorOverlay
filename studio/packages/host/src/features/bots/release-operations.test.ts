import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { removeTempDir } from "@amo-studio/testkit";
import { executeGit, releaseCheckout, snapshot, type OperationState } from "./release-operations.js";

it("commits only accepted fixture files, keeps the unrelated index and reconciles a lost local receipt",async()=>{
  const cwd=mkdtempSync(join(tmpdir(),"amo-test-release-files-"));
  const git=(...args:string[])=>execFileSync("git",args,{cwd,windowsHide:true,encoding:"utf8",stdio:"pipe"}).trim();
  try {
    git("init","-q");
    git("config","user.name","Fixture");
    git("config","user.email","fixture@example.invalid");
    git("config","commit.gpgsign","false");
    git("config","core.autocrlf","false");
    const put=(text:string)=>writeFileSync(join(cwd,"test.txt"),text);
    put("initial");
    git("add","test.txt");
    git("commit","-qm","initial");
    const request={operation:randomUUID(),request:"fixture",paths:["test.txt"],members:{fix:"fix",git:"git",publish:"pub"},commit:true,push:false,notes:"",releases:[]};
    const run:OperationState={...releaseCheckout(cwd,request),request,proofs:{}};
    expect(snapshot(run)).toBe("");
    writeFileSync(join(cwd,"other.txt"),"unrelated");
    git("add","other.txt");
    put("accepted");
    run.snapshot=snapshot(run);
    put("stale");
    await expect(executeGit(run,()=>{},()=>{})).rejects.toThrow(/变化/);
    expect(git("rev-parse","HEAD")).toBe(run.base);
    put("accepted");
    await executeGit(run,()=>{},()=>{});
    const sha=run.sha;
    expect(git("diff","--cached","--name-only")).toBe("other.txt");
    expect(git("diff","--name-only",run.base,"HEAD")).toBe("test.txt");
    run.sha=undefined;
    await executeGit(run,()=>{},()=>{});
    expect(run.sha).toBe(sha);
    expect(git("rev-list","--count","HEAD")).toBe("2");
  } finally { await removeTempDir(cwd); }
},20000);

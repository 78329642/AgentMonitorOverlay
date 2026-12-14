// GitHub only. The reviewed commit is exported to a clean directory, never the working tree.
// npm run release -- github studio 0.9.48 <full-sha> [--dry-run] [--expected-repo owner/name] [--notes-stdin]
// npm run release -- github-promote studio 0.9.48 [--dry-run] [--expected-repo owner/name]
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { constants, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { ANDROID, TOOLS, toolVersion, studio } from "./amo-tools.mjs";
import { failedAssertions, testFailureSummary } from "./release-test-report.mjs";
import { githubPublish } from "./github-release.mjs";

const args = process.argv.slice(2);
const [cmd = "status", ...rest] = args;
const has = (f) => rest.includes(f);
const flag = (f) => (rest.includes(f) ? rest[rest.indexOf(f) + 1] : undefined);
try {
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  // Not allowed here: run as it is.
}
function run(command, argv, opts = {}) {
  console.log(`\n> ${command} ${argv.join(" ")}`);
  const res = spawnSync(command, argv, { cwd: studio, stdio: "inherit", windowsHide: true, shell: process.platform === "win32", ...opts });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error(`${command} ${argv.join(" ")}: ${res.signal ?? "exit " + res.status}`);
}

async function tests(cwd, stage) {
  stage("types");
  run("npm", ["run", "typecheck"], { cwd });
  stage("tests");
  const json = join(tmpdir(), `amo-release-vitest-${process.pid}.json`);
  try {
    // Retain the existing Codex server exclusion. All other suites run with the release worker limit.
    run("npx", ["vitest", "run", "--maxWorkers=6", "--retry=1", "--reporter=default", "--reporter=json", `--outputFile.json=${json}`, "--exclude", "packages/host/src/runtime/codex/server-manager.test.ts"], { cwd });
  } catch (err) {
    console.error(err.message);
    let failed = [];
    try {
      failed = failedAssertions(JSON.parse(readFileSync(json, "utf8")), cwd);
      if (failed.length) {
        console.error(`全部失败用例（${failed.length}）`);
        for (const { label, message } of failed) console.error(`${label}\n${message}`);
      }
    } catch (reportError) { console.warn("未能读取测试报告", reportError); }
    throw new Error(testFailureSummary(failed));
  } finally {
    try { rmSync(json, { force: true }); } catch (err) { console.warn("未能清理测试报告", err); }
  }
}

try {
  if (cmd === "status") {
    for (const [id, spec] of Object.entries(TOOLS)) console.log(spec.description, toolVersion(id));
    console.log(ANDROID.description, toolVersion("android"));
  } else if (cmd === "github" || cmd === "github-promote") {
    if (has("--skip-tests")) throw new Error("GitHub 公开发布不能跳过测试。");
    const [id, version, sha] = rest;
    await githubPublish({ id, version, sha, promote: cmd === "github-promote", dryRun: has("--dry-run"),
      expectedRepo: flag("--expected-repo"), notes: has("--notes-stdin") ? readFileSync(0, "utf8") : "", run, tests,
      stage: (id) => process.send?.({ type: "release-stage", id }) });
  } else throw new Error("请选择 status、github 或 github-promote。");
} catch (err) {
  console.error(`\n发布停下了：${err.message}`);
  if (err.stack) console.error(err.stack);
  process.exitCode = 1;
}

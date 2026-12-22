// GitHub only. The reviewed commit is exported to a clean directory, never the working tree.
// npm run release -- github studio 0.9.48 <full-sha> [--dry-run] [--expected-repo owner/name] [--notes-stdin]
// npm run release -- github-promote studio 0.9.48 [--dry-run] [--expected-repo owner/name]
import { spawnSync } from "node:child_process";
import { checkReleaseEnvironment } from "./release-environment.mjs";
import { readFileSync, rmSync } from "node:fs";
import { constants, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { ANDROID, TOOLS, toolVersion, studio } from "./amo-tools.mjs";
import { failedAssertions, testFailureSummary } from "./release-test-report.mjs";
import { githubPublish, releaseBuildEnv } from "./github-release.mjs";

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
  const res = spawnSync(command, argv, { cwd: studio, stdio: "inherit", windowsHide: true, shell: process.platform === "win32", env: releaseBuildEnv(), ...opts });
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
  if (cmd === "github") await checkReleaseEnvironment();
  if (cmd === "delegated" && process.send) {
    // The owning Host checks revocation and persists the exact artifacts before acknowledging each write.
    const once = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("等待授权核对超时。")), 30000);
      process.once("message", value => { clearTimeout(timer); resolve(value); });
    });
    const { repository, branch, sha, notes, releases, proofs } = await once();
    await checkReleaseEnvironment();
    const publish = async (entry, promote, dryRun) => {
      const control = { branch, proof: proofs[entry.product], async record(proof) {
        const permission = once();
        process.send({ product:entry.product, proof });
        if (await permission !== true) throw new Error("授权已变化，已停止后续发布。");
        proofs[entry.product] = control.proof = proof;
      }};
      await githubPublish({ id:entry.product, version:entry.version, sha, notes, dryRun, promote, expectedRepo:repository, run, tests, control });
    };
    for (const entry of releases) await publish(entry, false, true);
    for (const entry of releases) {
      if (!proofs[entry.product]?.releaseId) await publish(entry, false, false);
      if (entry.promote && proofs[entry.product]?.status !== "published") await publish(entry, true, false);
    }
    process.disconnect();
  } else if (cmd === "status") {
    for (const [id, spec] of Object.entries(TOOLS)) console.log(spec.description, toolVersion(id));
    console.log(ANDROID.description, toolVersion("android"));
  } else if (cmd === "github" || cmd === "github-promote") {
    if (has("--skip-tests")) throw new Error("GitHub 公开发布不能跳过测试。");
    const [id, version, candidate] = rest;
    const sha = candidate?.startsWith("--") ? undefined : candidate;
    await githubPublish({ id, version, sha, promote: cmd === "github-promote", dryRun: has("--dry-run"),
      expectedRepo: flag("--expected-repo"), notes: has("--notes-stdin") ? readFileSync(0, "utf8") : "", run, tests,
      stage: (id) => process.send?.({ type: "release-stage", id }) });
  } else throw new Error("请选择 status、github 或 github-promote。");
} catch (err) {
  console.error(`\n发布停下了：${err.message}`);
  if (err.stack) console.error(err.stack);
  if (cmd === "delegated" && process.connected) {
    process.send({ error: "发布未完成，请核对预检、标签和附件。" });
    process.disconnect();
  }
  process.exitCode = 1;
}

import { relative } from "node:path";

// The terminal reporter can fold several failures together. Include all assertion messages from the JSON reporter too.
export function failedAssertions(report, cwd) {
  const failures = [];
  for (const suite of report.testResults ?? []) {
    const file = relative(cwd, suite.name ?? "").replaceAll("\\", "/");
    const bad = (suite.assertionResults ?? []).filter((a) => a.status === "failed");
    for (const item of bad) {
      failures.push({ label: `${file} › ${item.fullName ?? item.title}`, message: item.failureMessages?.join("\n") || suite.message || "" });
    }
    if (!bad.length && suite.status === "failed") failures.push({ label: file, message: suite.message ?? "" });
  }
  return failures;
}

export function testFailureSummary(failed) {
  if (!failed.length) return "自动化测试未完成，未收到失败用例。请查看测试进程的错误日志。";
  const files = new Set(failed.map(({ label }) => label.split(" › ")[0]));
  const first = failed[0].label.split(" › ")[0].split("/").pop();
  return `自动化测试有 ${failed.length} 项失败，涉及 ${files.size} 个文件。首个出错文件为 ${first}。`;
}

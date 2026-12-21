import { describe, expect, it } from "vitest";
import type { SessionItem } from "@amo-studio/protocol";
import { diffRows, recordedChanges, sessionReviewChanges, turnChanges } from "./changes.js";

it("关联输出文件名的写入脚本，不重复计数或猜测同名文件", () => {
  const edit = tool({ files: ["A.cs", "src/B.cs", "test/B.cs"].map(path => ({ path, change: "update", added: 31, removed: 0 })) });
  const script = { name: "shell", input: "files = ['A.cs','B.cs']; p.write_bytes(data)", detail: "A.cs\r\nA.cs\r\nB.cs\r\n" };
  const files = sessionReviewChanges([edit, tool(script), tool({ ...script, status: "failed" }), tool({ ...script, input: "ls A.cs" })]);
  expect(files.map(f => f.scripts.length)).toEqual([1, 0, 0]);
  expect(files[0]).toMatchObject({ edits: 1, added: 31, removed: 0 });
});

const base = { sessionId: "s", createdAt: "2026-10-14T00:00:00Z" };
let seq = 0;
const tool = (fields: Partial<Extract<SessionItem, { type: "tool" }>>): SessionItem => ({
  ...base,
  id: `i${++seq}`,
  seq,
  type: "tool",
  name: "edit",
  kind: "edit",
  summary: "",
  status: "completed",
  ...fields,
});

describe("会话里的脚本写入线索", () => {
  const shell = (input: string) => tool({ name: "shell", kind: "command", input });
  it("从批量写入的字典追溯函数参数和按语言拼出的路径，不把历史线索计为补丁", () => {
    const input = [
      "root=Path('Game')", "src=root/'Scripts'", "pending={}",
      "def edit(f,before,after):", " src=pending.get(f,f.read_text())", " pending[f]=src.replace(before,after)",
      "edit(src/'View.cs','x','y')", "f=root/'Settings.json'", "edit(f,'a','b')", "edit(f,'b','c')",
      "for i,lang in enumerate(['ch-zn','en']):", " pack=root/f'Packs/Pack_{lang}.asset'", " edit(pack,'a','b')",
      "for path,data in pending.items():", " raw=path.read_bytes()", " print(path.name,len(data)-len(raw))", " path.write_bytes(data.encode())",
    ].join("\n");
    const results = sessionReviewChanges([tool({ name: "shell", input, detail: "View.cs 72\r\nSettings.json -5" })]);
    expect(results.map(f => f.path)).toEqual(["Game/Scripts/View.cs", "Game/Settings.json", "Game/Packs/Pack_ch-zn.asset", "Game/Packs/Pack_en.asset"]);
    expect(results.every(f => f.scripts.length === 1 && !f.edits && !f.patches.length && !f.added && !f.removed)).toBe(true);
  });
  it("不从只读字典、重置的集合、动态路径或未调用的函数推断写入", () => {
    const input = [
      "root=Path('Game')", "pending={}", "other={}", "other[root/'read.txt']=data",
      "def edit(f, text):", " pending[f]=text", "edit(root/'old.txt', text)", "pending={}",
      "edit(root/'removed.txt', text)", "pending.clear()", "def unused(f, data):", " pending[f]=data",
      "edit(root/'../outside.txt', text)", "edit(next(root.rglob('unknown.txt')), text)",
      "for path,data in other.items():", " print(path.name)",
      "for path,data in pending.items():", " path.write_text(data)",
    ].join("\n");
    expect(sessionReviewChanges([shell(input)])).toEqual([]);
  });
  it("循环变量被改写后只保留明确的写入目标", () => {
    const files = sessionReviewChanges([shell("d={}\nd[Path('skip.txt')]=data\nfor p,v in d.items():\n p=Path('actual.txt')\n p.write_text(v)")]);
    expect(files.map(f => f.path)).toEqual(["actual.txt"]);
  });
  it("从无输出的写入命令找目标，合并同路径的补丁，保留补丁原有统计", () => {
    const files = sessionReviewChanges([
      shell("$root='Game'; $src=\"$root/View\"; $path=\"$src/A.cs\"; [IO.File]::WriteAllText([IO.Path]::GetFullPath($path), $code)"),
      shell("node -e \"require('node:fs').writeFileSync('a.txt','ok')\""),
      shell("Set-Content -LiteralPath './A.txt' -Value test"),
      tool({ files: [{ path: "a.txt", change: "update", added: 1, removed: 2 }] }),
    ]);
    expect(files.map(f => [f.path, f.scripts.length, f.edits, f.added])).toEqual([["a.txt", 2, 1, 1], ["Game/View/A.cs", 1, 0, 0]]);
  });
  it("识别 pathlib 写入、封装写入的函数和 Unity 项目下的保存路径", () => {
    const files = sessionReviewChanges([
      shell("a=Path('Game/Assets'); m=a/'UI'\np=m/'One.cs'; p.write_bytes(data)\ndef patch(file, pairs):\n p=m/file; s=p.read_text()\n p.write_text(s)\npatch('Two.cs',[])"),
      shell("var path=\"Assets/UI/View.prefab\";\nPrefabUtility.SaveAsPrefabAsset(root,path,out bool ok);\n'@; unity command --project-path \"Game\" eval --code $src"),
    ]);
    expect(files.map(f => f.path)).toEqual(["Game/Assets/UI/One.cs", "Game/Assets/UI/Two.cs", "Game/Assets/UI/View.prefab"]);
    expect(files.every(f => !f.patches.length)).toBe(true);
  });
  it("按条件复制时只列目标，忽略读取路径和搜索结果", () => {
    const files = sessionReviewChanges([
      shell("a=Path('Game');\nfor src,dst in [('generated.cs','UI/Id.cs'),('a.bin','data/b.bin')]:\n p=a/dst; data=(t/src).read_bytes()\n if data:\n  shutil.copyfile(t/src,p)"),
      shell("rg \"writeFileSync('example.js', data)\""),
    ]);
    expect(files.map(f => f.path)).toEqual(["Game/UI/Id.cs", "Game/data/b.bin"]);
  });
  it("排除只读、临时文件、路径不明确、越界和失败的命令", () => {
    expect(sessionReviewChanges([
      shell("Get-Content read.cs; git diff unrelated.cs"), shell("p.write_text(data)"), shell("Path('../other.cs').write_text(data)"),
      shell("Path('Game/.tmp/demo.json').write_bytes(b)"), shell("writeFileSync('/outside.txt', data)"),
      shell("p=Path('old.cs'); p=lookup(); p.write_text(s)"),
      { ...shell("writeFileSync('failed.cs', data)"), status: "failed" } as SessionItem,
    ])).toEqual([]);
  });
  it("实时记录优先于历史推断，不把未变化和冲突文件计入本轮", () => {
    const item = tool({
      name: "shell", kind: "command", input: "Set-Content skipped.txt no; Set-Content concurrent.txt no; Set-Content a.txt yes",
      scriptWrites: [{ path: "skipped.txt", result: "unchanged" }, { path: "concurrent.txt", result: "conflict" }, { path: "a.txt", result: "changed" }],
      files: [{ path: "a.txt", added: 1, removed: 0, change: "add", diff: "+yes" }],
    });
    expect(turnChanges([item]).map(f => f.path)).toEqual(["a.txt"]);
    expect(sessionReviewChanges([item]).map(f => [f.path, f.edits, f.scripts[0]?.result])).toEqual([["a.txt", 1, "changed"], ["concurrent.txt", 0, "conflict"]]);
  });
});

describe("turnChanges", () => {
  it("joins a file's edits, sums the counts and keeps the first-touched order", () => {
    const items: SessionItem[] = [
      tool({ kind: "read", name: "read", summary: "a.ts" }),
      tool({ files: [{ path: "src/a.ts", change: "update", added: 2, removed: 1, diff: "@@ -1 +1,2 @@\n-x\n+y\n+z" }] }),
      tool({ files: [{ path: "b.md", change: "add", added: 3, removed: 0, diff: "+1\n+2\n+3" }] }),
      tool({ files: [{ path: "src\\a.ts", change: "update", added: 1, removed: 0, diff: "@@ -5 +6 @@\n+w" }] }),
      tool({ status: "declined", files: [{ path: "c.ts", change: "update", added: 9, removed: 9 }] }),
      tool({ files: [{ path: "b.md", change: "delete", added: 0, removed: 3 }] }),
    ];
    const files = turnChanges(items);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "b.md"]);
    expect(files[0]).toMatchObject({ added: 3, removed: 1, edits: 2, change: "update" });
    expect(files[0]!.diff).toBe("@@ -1 +1,2 @@\n-x\n+y\n+z\n@@ -5 +6 @@\n+w");
    expect(files[1]).toMatchObject({ change: "delete", edits: 2, added: 3, removed: 3 });
  });

  it("a file made in the turn stays new however often it is edited", () => {
    const files = turnChanges([
      tool({ name: "write", files: [{ path: "n.ts", change: "add", added: 1, removed: 0, diff: "+a" }] }),
      tool({ files: [{ path: "n.ts", change: "update", added: 1, removed: 1, diff: "-a\n+b" }] }),
    ]);
    expect(files[0]!.change).toBe("add");
  });

  it("counts plain text in an added file and retains each patch in order", () => {
    const rawAdd = { path: "a.txt", change: "add", added: 0, removed: 0, diff: "one\r\ntwo\r\n" } as const;
    const update = { path: "a.txt", change: "update", added: 1, removed: 1, diff: "-two\n+three" } as const;
    const files = recordedChanges([tool({ files: [rawAdd] }), tool({ files: [update] })]);
    expect(files).toEqual([{ path: "a.txt", change: "add", added: 3, removed: 1, edits: 2, patches: [rawAdd, update] }]);
  });
});

describe("diffRows", () => {
  it("numbers the new file's lines from hunk headers", () => {
    const rows = diffRows({ change: "update", diff: "--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@\n a\n-b\n+c\n+d\n e\n\\ No newline at end of file" });
    expect(rows.map((r) => [r.kind, r.text, r.newLine])).toEqual([
      ["hunk", "@@ -1,3 +1,4 @@", undefined],
      ["ctx", "a", 1],
      ["del", "b", undefined],
      ["add", "c", 2],
      ["add", "d", 3],
      ["ctx", "e", 4],
    ]);
  });

  it("has no numbers without hunk headers, and shows a new file's text as added", () => {
    expect(diffRows({ change: "update", diff: "-old\n+new" }).map((r) => r.newLine)).toEqual([undefined, undefined]);
    expect(diffRows({ change: "add", diff: "one\ntwo\n" })).toEqual([
      { kind: "add", text: "one", newLine: 1 },
      { kind: "add", text: "two", newLine: 2 },
    ]);
    expect(diffRows({ change: "update" })).toEqual([]);
  });
});

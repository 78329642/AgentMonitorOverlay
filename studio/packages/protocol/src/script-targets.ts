// Shared by live snapshots and historical review. Resolve only local destinations
// from the recorded input, without executing source or consulting Git.
export const scriptWritePattern = /\b(?:write_bytes|write_text|writeFileSync|writeFile|appendFileSync|appendFile|WriteAllText|WriteAllBytes|WriteAllLines|AppendAllText|SaveAsPrefabAsset|shutil\.copy(?:file|2)?|unlinkSync|unlink)\s*\(|\bopen\([^,\n]+,\s*(?:mode\s*=\s*)?['"][wax]|\b(?:Set-Content|Add-Content|Out-File|Remove-Item)\b|(?:echo|printf)\s+.*>/i;

export function scriptTargets(command: string, cwd?: string): string[] {
  if (!scriptWritePattern.test(command)) return [];
  const targets = new Set<string>();
  const vars = new Map<string, string>();
  const helpers = new Map<string, string>();
  const unity = /\bunity\s+command\b[^\n]*?--project-path\s+(?:"([^"]+)"|'([^']+)'|([^\s;]+))/.exec(command);
  const project = unity?.[1] ?? unity?.[2] ?? unity?.[3];
  const base = cwd?.replace(/\\/g, "/").replace(/\/+$/, "");
  let directory: string | undefined = "";
  function resolve(expr: string): string | undefined {
    const literal = /^(?:Path\(\s*)?(['"])([^'"]{1,500})\1\s*\)?$/.exec(expr);
    if (literal) return literal[1] === '"' ? literal[2]!.replace(/\$\w+/g, k => vars.get(k) ?? k) : literal[2];
    const join = /^(\w+)\s*\/\s*['"]([^'"]{1,500})['"]$/.exec(expr);
    if (join) {
      const parent = vars.get(join[1]!);
      return parent && parent + "/" + join[2];
    }
    const psJoin = /^Join-Path\s+(\$\w+)\s+['"]([^'"]+)['"]$/i.exec(expr);
    if (psJoin) {
      const parent = vars.get(psJoin[1]!);
      return parent && parent + "/" + psJoin[2];
    }
    return vars.get(expr);
  }
  function add(value: string | undefined) {
    if (!value || value.length > 500) return;
    let path = value.replace(/\\/g, "/").replace(/^\.\//, "");
    if (/^(?:[a-z]:)?\//i.test(path)) {
      if (!base || !path.toLowerCase().startsWith(base.toLowerCase() + "/")) return;
      path = path.slice(base.length + 1);
    } else if (directory === undefined) return;
    else path = directory + path;
    if (/[:$<>"'|*?{}\x00-\x1f]/.test(path) || path.includes(String.fromCharCode(96))) return;
    if (path.split("/").some(part => !part || /^(?:\.{1,2}|\.git|\.tmp)$/i.test(part))) return;
    if (/\.[\w-]{1,16}$/.test(path)) targets.add(path);
  }

  // A helper may only stage contents. The keys become targets only when the
  // same dictionary is iterated and its key is the receiver of a pathlib write.
  const batches = new Map<string, Set<string>>();
  const staging = new Map<string, string>();
  let entries: { key: string; paths: Set<string> } | undefined;
  let loop: { name: string; values: string[]; paths: Map<string, string[]> } | undefined;
  function stage(batch: string, expr: string) {
    const keys = batches.get(batch);
    if (!keys) return;
    const values = loop?.paths.get(expr);
    if (values) for (const value of values) keys.add(value);
    else {
      const path = resolve(expr);
      if (path) keys.add(path);
    }
  }

  // Recognize a single pathlib binding in a function or a literal list of
  // (source, destination) pairs. Reading paths in the same block isn't a write.
  let block: { helper?: string; destinations?: string[]; arg: string; local?: string; root?: string } | undefined;
  for (const line of command.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      block = undefined;
      entries = undefined;
      loop = undefined;
    }
    const def = /^def\s+(\w+)\(\s*(\w+)\s*[,)]/.exec(line);
    if (def) {
      block = { helper: def[1]!, arg: def[2]! };
      helpers.delete(def[1]!);
      staging.delete(def[1]!);
      continue;
    }
    const items = /^for\s+(\w+)\s*,\s*(\w+)\s+in\s+(\w+)\.items\(\)\s*:\s*$/.exec(line);
    if (items) {
      const paths = batches.get(items[3]!);
      if (paths) entries = { key: items[1]!, paths };
      vars.delete(items[1]!);
      vars.delete(items[2]!);
      continue;
    }
    // Expand only a literal, bounded list and one plain placeholder.
    const enumeration = /^for\s+\w+\s*,\s*(\w+)\s+in\s+enumerate\(\s*\[([^\]]{1,1024})\]\s*\)\s*:\s*$/.exec(line);
    if (enumeration) {
      vars.delete(enumeration[1]!);
      const values = enumeration[2]!.split(",").map(s => /^(['"])([\w.-]+)\1$/.exec(s.trim())?.[2]);
      if (values.every(v => v !== undefined)) loop = { name: enumeration[1]!, values, paths: new Map() };
      continue;
    }
    const pairs = /^for\s+\w+\s*,\s*(\w+)\s+in\s+\[(.+)\]\s*:\s*$/.exec(line);
    if (pairs) {
      const destinations = Array.from(pairs[2]!.matchAll(/\(\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]\s*\)/g), m => m[1]!);
      block = { destinations, arg: pairs[1]! };
      continue;
    }
    for (const raw of line.split(";")) {
      const part = raw.trim().replace(/^(?:node|python3?|py)\s+-(?:c|e)\s+["']/, "");
      if (!part || /^(?:#|\/\/|(?:rg|grep|git|Write-Output|Select-String)\s)/i.test(part)) continue;
      const cd = /^(?:cd|Set-Location)\s+(?:-(?:LiteralPath|Path)\s+)?(.+)$/i.exec(part);
      if (cd) {
        const dest = (resolve(cd[1]!) ?? cd[1]!).replace(/\\/g, "/").replace(/^\.\//, "");
        directory = directory !== undefined && /^[\w./ -]+$/.test(dest) && !dest.startsWith("/") ? directory + dest.replace(/\/$/, "") + "/" : undefined;
        continue;
      }
      if (/^(?:echo|printf)\s/i.test(part)) {
        const redirect = /\s>{1,2}\s*("[^"]+"|'[^']+'|[\w./\\-]+)$/.exec(part);
        if (redirect) add(resolve(redirect[1]!) ?? redirect[1]);
        continue;
      }
      const assignment = /^(?:(?:var|const|let|string)\s+)?(\$?\w+)\s*=(?!=)\s*(.+)$/.exec(part);
      const entry = /^(\w+)\[([^\]]+)\]\s*=(?!=)/.exec(part);
      if (block) {
        if (block.helper && entry?.[2]?.trim() === block.arg) staging.set(block.helper, entry[1]!);
        const join = assignment && /^(\w+)\s*\/\s*(\w+)$/.exec(assignment[2]!);
        if (assignment && join?.[2] === block.arg) {
          block.local = assignment[1];
          block.root = vars.get(join[1]!);
        } else if (assignment && assignment[1] === block.local) {
          block.local = undefined;
        }
        const target = /^(\w+)\.write_(?:text|bytes)\s*\(/.exec(part)?.[1]
          ?? /^shutil\.copy(?:file|2)?\([^,]+,\s*(\w+)\s*[,)]/.exec(part)?.[1];
        if (block.root && target && target === block.local) {
          if (block.helper) helpers.set(block.helper, block.root);
          for (const dest of block.destinations ?? []) add(block.root + "/" + dest);
        }
        continue;
      }
      if (assignment) {
        const name = assignment[1]!, expr = assignment[2]!;
        if (entries?.key === name) entries = undefined;
        staging.delete(name);
        if (/^(?:\{\s*\}|dict\(\))$/.test(expr)) batches.set(name, new Set());
        else batches.delete(name);
        if (loop?.name === name) loop = undefined;
        if (loop) {
          loop.paths.delete(name);
          const template = /^(\w+)\s*\/\s*f(['"])([^'"{}]*)\{(\w+)\}([^'"{}]*)\2$/.exec(expr);
          const parent = template && vars.get(template[1]!);
          if (template && parent && template[4] === loop.name) {
            loop.paths.set(name, loop.values.map(value => parent + "/" + template[3] + value + template[5]));
          }
        }
        const value = resolve(expr);
        if (value && value.length <= 500) vars.set(name, value);
        else vars.delete(name);
      }
      const clear = /^(\w+)\.clear\(\)$/.exec(part);
      if (clear) batches.get(clear[1]!)?.clear();
      if (entry) stage(entry[1]!, entry[2]!.trim());
      if (staging.size) {
        const stagedCall = /^(\w+)\(\s*([^,]+),/.exec(part);
        const batch = stagedCall && staging.get(stagedCall[1]!);
        if (batch) stage(batch, stagedCall[2]!.trim());
      }
      const call = /^(\w+)\(\s*(['"])([^'"]+)\2\s*[,)]/.exec(part);
      if (call && helpers.has(call[1]!)) add(helpers.get(call[1]!) + "/" + call[3]);
      const python = /^(Path\(\s*['"][^'"]+['"]\s*\)|\w+)\.(?:write_text|write_bytes|unlink)\s*\(/.exec(part);
      if (python) {
        if (entries && python[1] === entries.key) {
          for (const path of entries.paths) add(path);
        } else add(resolve(python[1]!));
      }
      const opened = /\bopen\(\s*("[^"]+"|'[^']+'|\w+)\s*,\s*(?:mode\s*=\s*)?['"][wax][bt+]*['"]/.exec(part);
      if (opened) add(resolve(opened[1]!));
      const copy = /\bshutil\.copy(?:file|2)?\([^,]+,\s*("[^"]+"|'[^']+'|\w+)\s*[,)]/.exec(part);
      if (copy) add(resolve(copy[1]!));
      const write = /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|WriteAllText|WriteAllBytes|WriteAllLines|AppendAllText|unlinkSync|unlink)\s*\(\s*(?:\[IO\.Path\]::GetFullPath\(\s*)?("[^"]+"|'[^']+'|\$?\w+)\s*\)?\s*[,)]/i.exec(part);
      if (write) add(resolve(write[1]!));
      const ps = /(?:^|\|)\s*(?:Set-Content|Add-Content|Out-File|Remove-Item)\s+(?:-(?:LiteralPath|Path|FilePath)\s+)?("[^"]+"|'[^']+'|\$\w+|[\w./\\-]+)/i.exec(part);
      if (ps) add(/^[\w./\\-]/.test(ps[1]!) ? ps[1] : resolve(ps[1]!));
      const prefab = /\bPrefabUtility\.SaveAsPrefabAsset\([^,]+,\s*("[^"]+"|\w+)\s*[,)]/.exec(part);
      if (prefab && unity) {
        const asset = resolve(prefab[1]!);
        if (asset?.startsWith("Assets/")) add(project + "/" + asset);
      }
    }
  }
  return [...targets];
}

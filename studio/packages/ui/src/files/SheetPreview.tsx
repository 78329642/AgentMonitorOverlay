import { useEffect, useRef, useState } from "react";
import type { SheetPage } from "./sheet.worker.js";

export default function SheetPreview({ src, path }: { src: string; path: string }) {
  const worker = useRef<Worker | null>(null);
  const [page, setPage] = useState<SheetPage | string>("加载表格…");
  useEffect(() => {
    const reader = new Worker(new URL("./sheet.worker.ts", import.meta.url), { type: "module" });
    worker.current = reader;
    reader.onmessage = e => setPage(e.data);
    reader.onerror = () => setPage("表格加载失败。");
    reader.postMessage({ src: new URL(src, location.href).href, path });
    return () => reader.terminate();
  }, [src, path]);
  if (typeof page === "string") return <div className="fp-empty">{page}</div>;
  const { names, index, start, total, columns, rows, clipped } = page;
  return <div className="fp-sheet">
    <div className="fp-sheet-bar">
      <select aria-label="工作表" value={index} onChange={e => worker.current?.postMessage({ index: Number(e.target.value) })}>
        {names.map((name, i) => <option key={i} value={i}>{name}</option>)}
      </select>
      {total > 0 && <span>{start + 1}–{start + rows.length} / {total} 行</span>}
      {total > 100 && <>
        <button disabled={!start} onClick={() => worker.current?.postMessage({ index, start: start - 100 })}>上一页</button>
        <button disabled={start + rows.length >= total} onClick={() => worker.current?.postMessage({ index, start: start + 100 })}>下一页</button>
      </>}
      {clipped && <span>仅显示前 128 列</span>}
    </div>
    {!total ? <div className="fp-empty">空工作表</div> :
      <div className="fp-sheet-grid" key={index + "-" + start}>
        <table>
          <thead><tr><th />{columns.map(col => <th key={col}>{col}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{start + i + 1}</th>{row.map((value, j) => <td key={j}>{value}</td>)}</tr>)}</tbody>
        </table>
      </div>}
  </div>;
}

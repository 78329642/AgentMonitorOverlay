import { read, utils, type WorkBook } from "@e965/xlsx";

export interface SheetPage {
  names: string[];
  index: number;
  start: number;
  total: number;
  columns: string[];
  rows: string[][];
  clipped: boolean;
}

let book: WorkBook;
self.onmessage = async ({ data: { src, path, index = 0, start = 0 } }) => {
  try {
    if (src) {
      const response = await fetch(src);
      if (!response.ok) throw new Error();
      const limit = 32 * 1024 * 1024;
      if (Number(response.headers.get("content-length")) > limit) return self.postMessage("只支持预览 32 MB 以内的表格。");
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > limit) return self.postMessage("只支持预览 32 MB 以内的表格。");
      const text = /\.[ct]sv$/i.test(path);
      book = read(bytes, { type: "array", raw: true, cellHTML: false, ...(text ? { codepage: 65001, FS: /\.tsv$/i.test(path) ? "\t" : "," } : {}) });
    }
    const names = book.SheetNames;
    const sheet = book.Sheets[names[index]!]!;
    const end = sheet["!ref"] ? utils.decode_range(sheet["!ref"]).e : { r: -1, c: -1 };
    const total = end.r + 1;
    const columns = Array.from({ length: Math.min(128, end.c + 1) }, (_, i) => utils.encode_col(i));
    const rows = Array.from({ length: Math.min(100, total - start) }, (_, i) => columns.map(col => {
      const cell = sheet[col + (start + i + 1)];
      return cell?.f && cell.v == null ? "=" + cell.f : utils.format_cell(cell);
    }));
    self.postMessage({ names, index, start, total, columns, rows, clipped: end.c >= 128 } satisfies SheetPage);
  } catch {
    self.postMessage("无法读取表格，请检查文件是否损坏或加密。");
  }
};

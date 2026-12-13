import type { Manifest } from "./manifest.js";

export interface Source {
  manifest(tool: string, version: string): Promise<Manifest>;
  download(sha256: string, dest: string, onBytes: (n: number) => void): Promise<void>;
}

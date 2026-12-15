import * as T from "three";
import type { PreviewScene } from "./blend.worker.js";

function unpack(data: ArrayBuffer, signal: AbortSignal) {
  const worker = new Worker(new URL("./blend.worker.ts", import.meta.url), { type: "module" });
  return new Promise<PreviewScene | null>((resolve) => {
    const finish = (scene: PreviewScene | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      worker.terminate();
      resolve(scene);
    };
    const stop = () => finish(null);
    const timer = setTimeout(stop, 15000);
    signal.addEventListener("abort", stop, { once: true });
    worker.onerror = worker.onmessageerror = stop;
    worker.onmessage = (event) => finish(event.data);
    worker.postMessage(data, [data]);
  });
}

// Cache CPU data only. Each viewer owns and disposes its own GPU resources.
const cache = new Map<string, { scene: PreviewScene; size: number }>();
const limit = 64 * 1024 * 1024;

export async function directBlend(data: ArrayBuffer, signal: AbortSignal) {
  const key = new Uint8Array(await crypto.subtle.digest("SHA-256", data)).join(".");
  if (signal.aborted) return null;
  const hit = cache.get(key);
  const scene = hit?.scene ?? await unpack(data, signal);
  if (!scene || signal.aborted) return null;
  const root = new T.Group();
  const nodes: T.Object3D[] = [];
  const materials = scene.materials.map(m => new T.MeshStandardMaterial({
    color: new T.Color().fromArray(m.baseColor),
    emissive: new T.Color().fromArray(m.emissive),
    metalness: m.metallic, roughness: m.roughness,
    side: m.doubleSided ? T.DoubleSide : T.FrontSide,
    opacity: m.baseColor[3], transparent: m.alphaMode !== "opaque",
    vertexColors: m.vertexColors.baseColor === "multiply",
  }));
  let size = 0;
  for (const node of scene.nodes) {
    const object = new T.Group();
    nodes.push(object);
    object.position.fromArray(node.translation);
    object.quaternion.fromArray(node.rotation);
    object.scale.fromArray(node.scale);
    (nodes[node.parent] ?? root).add(object);
    if (node.hidden || node.mesh === null) continue;
    const mesh = scene.meshes[node.mesh]!;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute("normal", new T.BufferAttribute(mesh.normals, 3));
    if (mesh.colors) geometry.setAttribute("color", new T.BufferAttribute(mesh.colors, 4));
    geometry.setIndex(new T.BufferAttribute(mesh.indices, 1));
    size += mesh.positions.byteLength + mesh.normals.byteLength + mesh.indices.byteLength + (mesh.colors?.byteLength ?? 0);
    const slots = mesh.groups.map(({ start, triangleCount, material }, index) => {
      geometry.addGroup(start * 3, triangleCount * 3, index);
      return materials[material] ?? new T.MeshStandardMaterial();
    });
    object.add(new T.Mesh(geometry, slots.length ? slots : new T.MeshStandardMaterial()));
  }
  if (!size) return null;
  if (size <= limit) {
    cache.delete(key);
    cache.set(key, { scene, size });
    let total = [...cache.values()].reduce((sum, item) => sum + item.size, 0);
    for (const [id, item] of cache) {
      if (total <= limit && cache.size <= 8) break;
      total -= item.size;
      cache.delete(id);
    }
  }
  return { root, cached: !!hit };
}

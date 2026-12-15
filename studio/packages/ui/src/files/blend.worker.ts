import { readBlend } from "@arcue/blend";

async function unpack(data: ArrayBuffer) {
  const { nodes, meshes, materials, warnings, images } = await readBlend(new Uint8Array(data));
  // Leave evaluated geometry and texture resolution to Blender.
  if (!meshes.length || images.length || warnings.length || meshes.some(m => m.skin || m.morphTargets.length)) return null;
  return {
    nodes, materials,
    meshes: meshes.map(({ positions, normals, indices, colors, groups }) => ({ positions, normals, indices, colors, groups })),
  };
}

export type PreviewScene = NonNullable<Awaited<ReturnType<typeof unpack>>>;

self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  const scene = await unpack(data).catch(() => null);
  const buffers = new Set<ArrayBuffer>();
  for (const mesh of scene?.meshes ?? []) {
    for (const array of [mesh.positions, mesh.normals, mesh.indices, mesh.colors]) {
      if (array) buffers.add(array.buffer as ArrayBuffer);
    }
  }
  self.postMessage(scene, { transfer: [...buffers] });
};

import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { directBlend } from "./blendPreview.js";

function dispose(model: T.Object3D) {
  model.traverse((item) => {
    if (item instanceof T.SkinnedMesh) item.skeleton?.dispose();
    if (!(item instanceof T.Mesh || item instanceof T.Line || item instanceof T.Points)) return;
    item.geometry.dispose();
    for (const material of [item.material].flat()) {
      for (const value of Object.values(material)) if (value instanceof T.Texture) value.dispose();
      material.dispose();
    }
  });
}

async function parse(data: ArrayBuffer, path: string, draw: () => void) {
  const manager = new T.LoadingManager(draw);
  // Local models may reference arbitrary network paths. Only embedded textures are available here.
  manager.setURLModifier((url) => /^(blob:|data:)/i.test(url) ? url : "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=");
  if (/\.obj$/i.test(path)) return new OBJLoader(manager).parse(new TextDecoder().decode(data));
  if (/\.fbx$/i.test(path)) return new FBXLoader(manager).parse(data, "");
  return (await new GLTFLoader(manager).parseAsync(data, "")).scene;
}

export default function ModelPreview({ src, path }: { src: string; path: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("加载模型…");
  useEffect(() => {
    const host = box.current!;
    const abort = new AbortController();
    const { signal } = abort;
    const scene = new T.Scene();
    const camera = new T.PerspectiveCamera(40, 1, 0.001, 1000);
    let renderer: T.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    const draw = () => {
      if (!signal.aborted) renderer?.render(scene, camera);
    };
    const resize = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h || !renderer) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      draw();
    });
    const reset = () => {
      const half = Math.atan(Math.tan(Math.PI / 9) * Math.min(1, camera.aspect));
      camera.position.set(1, 0.65, 1.6).setLength(1.08 / Math.sin(half));
      controls!.target.set(0, 0, 0);
      controls!.update();
      draw();
    };
    async function read(url: string) {
      const response = await fetch(url, { signal });
      if (!response.ok) {
        const info = await response.json().catch(() => null);
        if (!signal.aborted) setMessage(info?.error?.message || "读取模型失败。");
        return;
      }
      return response;
    }
    async function load() {
      const blend = /\.blend$/i.test(path);
      let response = await read(blend ? src + "&format=source" : src);
      if (!response || signal.aborted) return;
      let direct = null;
      // Older hosts always send GLB, even when the viewer asks for source bytes.
      if (blend && !response.headers.get("content-type")?.includes("model/gltf-binary")) {
        direct = await directBlend(await response.arrayBuffer(), signal).catch(() => null);
        if (signal.aborted) return;
        if (!direct) {
          setMessage("正在用 Blender 转换模型…");
          response = await read(src);
          if (!response || signal.aborted) return;
        }
      }
      const model = direct?.root ?? await parse(await response.arrayBuffer(), path, draw);
      if (signal.aborted) return dispose(model);
      const group = new T.Group();
      scene.add(group);
      group.add(model);
      const bounds = new T.Box3().setFromObject(model, true).getBoundingSphere(new T.Sphere());
      if (!(bounds.radius > 0 && Number.isFinite(bounds.radius))) return setMessage("没有可显示的模型。");
      group.scale.setScalar(1 / bounds.radius);
      group.position.copy(bounds.center).multiplyScalar(-1 / bounds.radius);
      const key = new T.DirectionalLight(0xffffff, 2.2);
      key.position.set(4, 6, 3);
      scene.add(key, new T.HemisphereLight(0xffffff, 0xbac6df, 1.8));
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      const canvas = renderer.domElement;
      if (blend) canvas.dataset.blend = direct ? (direct.cached ? "cache" : "worker") : "blender";
      canvas.style.position = "absolute";
      canvas.setAttribute("aria-label", "三维模型");
      host.append(canvas);
      camera.aspect = host.clientWidth / host.clientHeight || 1;
      controls = new OrbitControls(camera, canvas);
      controls.minDistance = 0.05;
      controls.maxDistance = 300;
      controls.addEventListener("change", draw);
      canvas.ondblclick = reset;
      resize.observe(host);
      reset();
      setMessage("");
    }
    load().catch(() => {
      if (!signal.aborted) setMessage("无法显示模型，请检查文件格式和 WebGL 支持。");
    });
    return () => {
      abort.abort();
      resize.disconnect();
      controls?.dispose();
      dispose(scene);
      renderer?.domElement.remove();
      renderer?.dispose();
    };
  }, [src, path]);
  return (
    <div ref={box} style={{ position: "relative", flex: 1, minHeight: 0, overflow: "hidden" }}>
      {message ? <div className="fp-empty">{message}</div> :
        <span className="small dim" style={{ position: "absolute", bottom: 12, left: 16, pointerEvents: "none", zIndex: 1 }}>拖动旋转 · 滚轮缩放 · 双击复位</span>}
    </div>
  );
}

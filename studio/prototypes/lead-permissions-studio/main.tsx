import { Activity, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import "../../packages/ui/src/styles/base.css";
import "../../packages/ui/src/styles/controls.css";
import "../../packages/ui/src/settings/settings.css";
import "../../packages/ui/src/platforms/gorilla/platform-settings.css";
import "../../packages/ui/src/platforms/gorilla/intake.css";
import "../../packages/ui/src/styles/workbench.css";
import "../../packages/ui/src/styles/motion.css";
import { SettingsDialog } from "../../packages/ui/src/settings/SettingsDialog.js";
import { IconShield } from "../../packages/ui/src/chat/icons.js";
import { setSkin } from "./PreviewParts.js";
import "./preview.css";

// 构建时的设置窗口只有关闭事件，不接收生产环境 HostLink。
const PreviewDialog: ComponentType<{onClose: () => void}> = SettingsDialog as ComponentType<{onClose: () => void}>;
function App() {
  const [open, setOpen] = useState(true);
  return <>
    {!open && <main className="preview-launch">
      <IconShield />
      <h1>主控读写权限</h1>
      <p>离线原型已关闭。演示设置保留在本页，刷新后还原。</p>
      <button type="button" className="btn-primary" onClick={() => setOpen(true)}>重新打开设置</button>
    </main>}
    <Activity mode={open ? "visible" : "hidden"}>
      <PreviewDialog onClose={() => setOpen(false)} />
    </Activity>
  </>;
}

setSkin("carbon-cyan");
createRoot(document.getElementById("root")!).render(<App />);

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, type HostLink } from "../host/client.js";
import type { ShortcutItem } from "../shell/WorkbenchShortcuts.js";
import { cardsFor, reason, type Bridge, type Connection } from "./model.js";
import { aliasFor, desktopMemory, home, reminders, scopedRunner, visit, type Place, type Trail } from "./desktopModel.js";
import { useDevices } from "./useDevices.js";

const aliasKey = "studio.deviceNames.v1";
function readNames(): Record<string, string> {
  try {
    const names: unknown = JSON.parse(localStorage.getItem(aliasKey) ?? "{}");
    if (names && typeof names === "object") return Object.fromEntries(Object.entries(names).filter(([, v]) => typeof v === "string"));
  } catch { /* A disabled localStorage shouldn't prevent connecting. */ }
  return {};
}

export function useDeviceDesk(link: HostLink | null) {
  const memory = useMemo(desktopMemory, []);
  const manager = useMemo<Bridge>(() => ({
    state: () => call(link!, "GET /api/devices", {}),
    change: input => call(link!, "POST /api/devices", {}, input),
    run: (id, action) => call(link!, "POST /api/devices/command", {}, { id, action }),
    vault: memory.vault, desktop: true,
  }), [link?.url, link?.token, memory]);
  const sync = useDevices(manager, !!link);
  const { devices, connections, read, resync, notify } = sync;
  const [names, setNames] = useState(readNames);
  const [selected, select] = useState("");
  const [inbox, setInbox] = useState(false);
  const [trails, setTrails] = useState<Record<string, Trail>>({});
  const peers = useMemo(() => Object.values(connections).map(c => ({
    ...c, peer: { ...c.peer, name: aliasFor(devices?.peers.find(p => p.id === c.peer.id) ?? c.peer, devices?.peers ?? [], names) },
  })), [connections, devices, names]);
  const current = peers.find(c => c.peer.id === selected);
  const selectedNow = useRef<Connection | undefined>(undefined);
  const scope = current?.data?.scope;
  const last = useRef(connections);
  useLayoutEffect(() => {
    selectedNow.current = current;
    // Remove navigation to previously accessible content as soon as a grant is lost.
    for (const [id, old] of Object.entries(last.current)) {
      const next = connections[id];
      if (!old.data || (next?.data && next.data.scope === old.data.scope)) continue;
      setTrails(all => {
        const copy = { ...all };
        const previous = copy[id];
        const at = previous?.places[previous.index];
        delete copy[id];
        if (next?.data && at?.card && cardsFor([next]).some(c => c.taskId === at.card && (!at.session || c.sessions.some(s => s.id === at.session)))) {
          copy[id] = visit(home, { card: at.card, session: at.session });
        }
        return copy;
      });
    }
    last.current = connections;
  }, [connections, current]);

  const reload = useCallback(async () => {
    if (!link) return;
    try {
      const next = await manager.state();
      if (!devices || JSON.stringify(devices.peers) !== JSON.stringify(next.peers)) await resync(next);
    } catch (e) { notify(reason(e)); }
  }, [link?.url, link?.token, manager, devices, resync, notify]);
  useEffect(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [reload]);
  const refreshPeer = useCallback(() => {
    const c = selectedNow.current;
    if (c && c.peer.id === selected) void read(c.peer, true);
  }, [selected, read]);
  const bridge = useMemo<Bridge>(() => {
    const run = scopedRunner(selected, scope, () => selectedNow.current, manager.run);
    const denied = async (): Promise<never> => { throw new Error("请在本机的设备连接设置中管理电脑"); };
    return {
      state: denied, change: denied, vault: memory.forPeer(selected),
      async run(id, action) {
        try { return await run(id, action); }
        catch (e) {
          if (/未授权或已撤销|连接或权限已变化|未能连接|连接中断|超时|断开|网络/.test(reason(e))) refreshPeer();
          throw e;
        }
      },
    };
  }, [manager, selected, scope, memory, refreshPeer]);

  const remember = (id: string, value: string) => {
    const next = { ...names };
    if (value.trim()) next[id] = value.trim().slice(0, 32);
    else delete next[id];
    setNames(next);
    try { localStorage.setItem(aliasKey, JSON.stringify(next)); }
    catch { notify("当前窗口已使用此备注，无法保存到本机"); }
  };
  const go = useCallback((id: string, place: Place, replace = false) => {
    setTrails(all => ({ ...all, [id]: visit(all[id] ?? home, place, replace) }));
    setInbox(false);
  }, []);
  const choose = useCallback((id: string, place?: Place) => {
    select(id);
    setInbox(false);
    if (id && place) go(id, place);
  }, [go]);
  const trail = trails[selected] ?? home;
  const step = (dir: -1 | 1) => {
    if (inbox) { setInbox(false); return; }
    setTrails(all => {
      const old = all[selected];
      if (!old || !old.places[old.index + dir]) return all;
      return { ...all, [selected]: { ...old, index: old.index + dir } };
    });
  };
  const cards = useMemo(() => cardsFor(peers), [peers]);
  const notices = useMemo(() => reminders(cards), [cards]);
  return {
    ...sync, manager, bridge, names, remember, selected, current, peers, choose,
    localName: names.local ? "本机 · " + names.local : "本机",
    reload, refreshPeer, cards, notices, inbox, setInbox, step, trail, place: trail.places[trail.index]!,
    visit: (place: Place, replace = false) => go(selected, place, replace),
  };
}

export type DeviceDesk = ReturnType<typeof useDeviceDesk> & {
  manage(): void;
  open(id: string, place?: Place): void;
  localItems: ShortcutItem[];
  count: number;
  countUpdate: boolean;
  managePeers: boolean;
};
export const DeviceContext = createContext<DeviceDesk | null>(null);
export function useDesk() {
  const desk = useContext(DeviceContext);
  if (!desk) throw new Error("未连接本机工作台");
  return desk;
}

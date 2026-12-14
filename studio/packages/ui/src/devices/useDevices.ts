import { useCallback, useEffect, useRef, useState } from "react";
import type { DeviceMessage, DevicePeer, DeviceResult, DeviceState, RemoteAction } from "@amo-studio/protocol";
import { combine, initial, reason, replayAfter, type Bridge, type Connection, type Prefs } from "./model.js";

export function useDevices(bridge:Bridge,enabled=true) {
  const [devices,setDevices]=useState<DeviceState>();
  const [prefs,setPrefs]=useState<Prefs>(initial);
  const [connections,setConnections]=useState<Record<string,Connection>>({});
  const [warning,notify]=useState("");
  const [loading,setLoading]=useState(false);
  const epoch=useRef(0), requests=useRef(new Map<string,number>()), configuration=useRef(0);
  const peers=useRef<Record<string,Connection>>({});
  const config=useRef(prefs);
  const persist=useCallback((key:string,value:unknown)=>{
    bridge.vault?.save(key,value).catch(()=>notify("未能保存到本机，请检查可用空间"));
  },[bridge]);
  const change=useCallback((patch:Partial<Prefs>)=>{
    const next={...config.current,...patch};
    config.current=next; setPrefs(next); persist("prefs",next);
  },[persist]);
  const discard=useCallback((peer:string)=>{
    void bridge.vault?.clear("pc/"+peer+"/").catch(()=>notify("清理缓存失败"));
    const p=config.current;
    change({favorites:p.favorites.filter(f=>!f.startsWith(peer+"/")),last:p.last?.peer===peer?undefined:p.last});
  },[bridge,change]);
  const read=useCallback(async (peer:DevicePeer,force=false)=>{
    const key=peer.id, n=++epoch.current;
    if(!peers.current[key] || peers.current[key]?.peer.address!==peer.address || !force && requests.current.has(key)) return;
    requests.current.set(key,n);
    const valid=()=>requests.current.get(key)===n;
    const previous=peers.current[key];
    try {
      const fetchList=()=>bridge.run(key,{op:"list",edition:2,directory:true});
      let data:DeviceResult;
      try {data=await fetchList();}
      catch(e) {
        // A transient socket reset during a Wi-Fi switch must not unmount an open form.
        // Only repeat this read. Never retry a submission or a trust / authorization error.
        if(!valid()||!previous?.data||!/未能连接|超时|连接失败|断开|连接中断|网络/.test(reason(e)))throw e;
        await new Promise(resolve=>window.setTimeout(resolve,450));
        if(!valid())return;
        data=await fetchList();
      }
      if(!valid())return;
      if(!Array.isArray(data.sessions)||!Array.isArray(data.rights)) throw new Error("电脑返回的数据不完整，请更新 Studio");
      if(previous?.data && previous.data.scope!==data.scope) discard(key);
      const unchanged=!!previous?.data&&JSON.stringify(previous.data)===JSON.stringify(data);
      if(unchanged&&!previous.error&&!previous.offline&&bridge.desktop)return;
      const last=Date.now();
      peers.current={...peers.current,[key]:{peer,data,last}};
      if(config.current.cache && !unchanged) persist("pc/"+key+"/list",{data,last});
    }catch(err) {
      if(!valid())return;
      const error=reason(err);
      const offline=/未能连接|超时|连接失败|断开|连接中断|网络/.test(error);
      if(!offline && previous?.data) discard(key);
      peers.current={...peers.current,[key]:{peer,data:offline&&config.current.cache?previous?.data:undefined,error,last:previous?.last,offline}};
    }finally{
      if(valid()){requests.current.delete(key);setConnections(peers.current);}
    }
  },[bridge,discard,persist]);
  const resync=useCallback(async (next:DeviceState,first=false)=>{
    const old=peers.current, revision=++configuration.current;
    for(const key of Object.keys(old)) if(!next.peers.some(p=>p.id===key)) {requests.current.delete(key);discard(key);}
    const entries=await Promise.all(next.peers.map(async peer=>{
      const saved=first&&config.current.cache ? await bridge.vault?.read<Pick<Connection,"data"|"last">>("pc/"+peer.id+"/list").catch(()=>undefined):undefined;
      const previous=peers.current[peer.id];
      if(previous?.peer.address===peer.address)return [peer.id,previous] as const;
      if(previous)requests.current.delete(peer.id);
      // Relocation verifies the same pinned identity on the Host. Keep its read-only view until the next list.
      const cached=previous?.data?{data:previous.data,last:previous.last}:saved;
      return [peer.id,{peer,...cached,offline:!!cached}] as const;
    }));
    if(revision!==configuration.current)return;
    peers.current=Object.fromEntries(entries);
    setConnections(peers.current);setDevices(next);
  },[bridge,discard]);
  useEffect(()=>{
    if(!enabled)return;
    let live=true;
    void (async()=>{
      const p=await bridge.vault?.read<Prefs>("prefs").catch(()=>undefined);
      const state=await bridge.state();
      if(!live)return;
      config.current={...initial,...p};
      setPrefs(config.current);
      await resync(state,true);
    })().catch(err=>notify(reason(err)));
    return ()=>{live=false;configuration.current++;requests.current.clear();};
  },[bridge,resync,enabled]);
  useEffect(()=>{
    if(!enabled||!devices?.peers.length) return;
    const tick=()=>{if(!document.hidden)for(const p of devices.peers)void read(p);};
    tick();
    const timer=setInterval(tick,4000);
    document.addEventListener("visibilitychange",tick);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",tick);};
  },[devices,read,enabled]);
  const refresh=useCallback(async()=>{
    if(!devices)return;
    setLoading(true);notify("");
    try {await Promise.all(devices.peers.map(p=>read(p,true)));} finally {setLoading(false);}
  },[devices,read]);
  return {devices,connections,prefs,warning,notify,loading,change,resync,refresh,read,persist};
}

export type Feed = ReturnType<typeof useFeed>;
export function useFeed(bridge:Bridge,conn:Connection,sessionId:string,cache:boolean,refresh:()=>void) {
  const [rows,setRows]=useState<DeviceMessage[]>([]);
  const [outstanding,setOutstanding]=useState<DeviceMessage[]>([]);
  const [older,setOlder]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [pageBusy,setPageBusy]=useState(false);
  const current=useRef<DeviceMessage[]>([]);
  const pulling=useRef(false), writing=useRef(false), epoch=useRef(0);
  const id=conn.peer.id, version=conn.data?.edition, scope=conn.data?.scope;
  const ready=!!conn.data&&!conn.error&&!conn.offline;
  const cacheKey="pc/"+id+"/history/"+sessionId;
  const store=useCallback((next:DeviceMessage[])=>{
    if(next===current.current)return;
    current.current=next;setRows(next);
    if (cache && bridge.vault) {
      const recent=next.slice(-3000);
      let bytes=0, i=recent.length;
      while(i>0 && (bytes+=JSON.stringify(recent[i-1]).length)<650000)i--;
      void bridge.vault.save(cacheKey,{scope,rows:recent.slice(i)}).catch(()=>setError("历史缓存未保存，请检查设备空间"));
    }
  },[bridge,cacheKey,cache,scope]);
  const fetchLatest=useCallback(async()=>{
    if(!ready||pulling.current)return;
    pulling.current=true;
    const seq=++epoch.current;
    try {
      const previous=current.current;
      let after=version===2?replayAfter(previous):undefined;
      let changed=previous;
      for(let pages=0;pages<50;pages++){
        const result:DeviceResult=await bridge.run(id,{op:"history",sessionId,edition:2,after});
        if(epoch.current!==seq)return;
        if(result.scope!==scope){refresh();return;}
        changed=combine(changed,result.messages??[]);
        if(result.outstanding)setOutstanding(old=>JSON.stringify(old)===JSON.stringify(result.outstanding)?old:result.outstanding!);
        if(!previous.length)setOlder(!!result.older);
        if(!result.more || !result.cursor || result.cursor===after)break;
        after=result.cursor;
      }
      store(changed);
      setLoaded(true);setError("");
    }catch(err){if(seq===epoch.current)setError(reason(err));}
    finally{if(seq===epoch.current)pulling.current=false;}
  },[bridge,id,sessionId,scope,version,store,ready,refresh]);
  useEffect(()=>{
    let live=true, timer:number;
    async function poll(){
      if(!live)return;
      if(!document.hidden && !writing.current)await fetchLatest();
      if(live)timer=window.setTimeout(poll,current.current.some(r=>r.streaming||r.operation?.status==="running")?1000:2800);
    }
    const wake=()=>{if(!document.hidden)void fetchLatest();};
    void (async()=>{
      if(!current.current.length && cache && bridge.vault) {
        const result=await bridge.vault.read<{scope?:string;rows:DeviceMessage[]}>(cacheKey).catch(()=>undefined);
        if(live&&result?.rows.length&&result.scope===scope){
          current.current=result.rows;setRows(result.rows);setLoaded(true);
          setOlder((result.rows[0]?.seq??1)>1);
        }
      }
      void poll();
    })();
    document.addEventListener("visibilitychange",wake);
    return ()=>{live=false;clearTimeout(timer);epoch.current++;pulling.current=false;document.removeEventListener("visibilitychange",wake);};
  },[fetchLatest,cache,bridge,cacheKey,scope]);
  async function more(){
    if(!ready||!current.current[0]||pageBusy)return;
    setPageBusy(true);
    try{
      const reply=await bridge.run(id,{op:"history",sessionId,before:current.current[0].seq,edition:2});
      if(reply.scope!==scope)return refresh();
      store(combine(current.current,reply.messages??[]));
      setOlder(!!reply.older);
    }catch(err){setError(reason(err));}finally{setPageBusy(false);}
  }
  async function send(action:RemoteAction){
    if(writing.current || !ready)throw new Error("电脑当前未连接");
    writing.current=true;setBusy(true);
    try{
      const reply=await bridge.run(id,action);
      refresh();
      epoch.current++;pulling.current=false;
      void fetchLatest();
      return reply;
    }finally{writing.current=false;setBusy(false);}
  }
  return {rows,outstanding,older,loaded,busy,pageBusy,error,ready,more,send,fetchLatest};
}

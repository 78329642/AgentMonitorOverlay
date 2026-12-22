import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createServer, connect } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DeviceState, Workspace } from "@amo-studio/protocol";
import { launchStudio, studioRoot } from "../support/studio.js";

// Opt-in. Start an isolated read-only emulator; never pick a connected phone or install during ordinary e2e.
test("Android app pairs with an isolated Studio, sends a message and reconnects", async () => {
  test.skip(process.env.STUDIO_DIRECT_EMULATOR !== "emulator-5580", "Requires a disposable emulator with APK installed");
  test.setTimeout(460000);
  const adb = (...args:string[]) => execFileSync("adb",["-s","emulator-5580", ...args],{timeout:args[0]==="install"?90000:20000,windowsHide:true,maxBuffer:8000000});
  const shell = (...args:string[]) => adb("shell",...args).toString().trim();
  expect(shell("getprop","ro.kernel.qemu")).toBe("1");
  const focus=process.env.STUDIO_DIRECT_FOCUS==="1"; // Optional system notification and reconnection coverage.
  const focus5=focus&&process.env.STUDIO_DIRECT_FOCUS5==="1";
  const mobile=process.env.STUDIO_DIRECT_MOBILE==="1",transfer=process.env.STUDIO_DIRECT_TRANSFER==="1";
  const dir = join(studioRoot,"screenshots","android",transfer?"v080-transfer":mobile?"v080":focus5?"v050":focus?"v040":"v31");
  mkdirSync(dir,{recursive:true});
  const shot = (name:string) => writeFileSync(join(dir,name+".png"),adb("exec-out","screencap","-p"));
  let received=false;
  const studio = await launchStudio({mockScript:req=>{
    if(req.lastUserText.includes("inline-ok"))received=true;
    if(req.lastUserText.includes("shared-mobile"))return {kind:"text",text:"已收到手机分享的文字"};
    if(!received&&req.lastUserText.includes("Focus-inline-test")&&!req.afterToolOutput)
      return {kind:"function_call",name:"request_user_input_async",arguments:{questions:[{title:"填写测试代号"}]}};
    return {kind:"text",text:req.lastUserText.includes("Android-smoke")
    ? "已收到手机发来的消息。\n\n### 连接检查\n\n| 检查项 | 结果 |\n| --- | --- |\n| 设备授权 | 通过 |\n| 任务同步 | 通过 |\n\n```ts\nconst status = 'connected';\n```\n\n[查看测试记录](report.md) · [交互示例](demo.html)"
    : req.lastUserText.includes("筛选")?"保留项目和状态两个筛选条件，切换项目时重置状态。":req.lastUserText.includes("发布包")?"已核对安装包签名，下一步检查更新流程。":"设备已连接，正在验证会话同步。" };
  }});
  const change = (body:unknown) => studio.api<DeviceState>("POST","/api/devices",body);
  const view = () => adb("exec-out","uiautomator","dump","/dev/tty").toString();
  const tap = async (label:string) => {
    let match:RegExpExecArray|null = null;
    await expect.poll(()=>{
      const rows=view().split("<node ").filter(x=>x.includes('package="dev.amo.studio.direct"'));
      if(label==="report.md")rows.reverse();
      const row = label==="描述要做的任务" ? rows.filter(x=>x.includes('class="android.widget.EditText"')).at(-1) :
        rows.find(x=>x.includes('text="'+label+'"')||x.includes('content-desc="'+label+'"')||x.includes('text="'+label+' ')) ??
        rows.find(x=>x.includes('text="'+label)||x.includes('content-desc="'+label));
      match = row ? /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(row) : null;
      return !!match;
    },{timeout:22000,message:"等待安卓按钮 "+label}).toBe(true);
    const [x,y,w,h] = (match! as RegExpExecArray).slice(1).map(Number);
    shell("input","tap",String(Math.floor((x!+w!)/2)),String(Math.floor((y!+h!)/2)));
  };
  const pkg = "dev.amo.studio.direct";
  let offline=false;
  const tunnel = createServer(socket=>{
    if(offline){socket.destroy();return;}
    const remote = connect(port,"127.0.0.1");
    socket.on("error",()=>remote.destroy());remote.on("error",()=>socket.destroy());
    socket.pipe(remote).pipe(socket);
  });
  let port=0;
  try {
    const project=studio.workspace("StudioLab");
    writeFileSync(join(project,"report.md"),"# 文件预览成功\n\n来自电脑工作区。");
    writeFileSync(join(project,"demo.html"),"<title>离线测试</title><p id='status'>等待加载</p><script>document.getElementById('status').innerText = typeof window.StudioDirect==='undefined' ? '独立预览成功' : '错误的桥接';</script>");
    const ws = await studio.api<Workspace>("POST","/api/workspaces",{path:project});
    for (const title of ["梳理任务看板的筛选条件","核对发布包的文件清单","验证手机与电脑的配对流程"]) {
      await studio.api("POST","/api/tasks",{title,workspaceId:ws.id,firstSession:{profileId:"codex-mock",text:title}});
    }
    const oldClient = /versionName=0\.[123]\.0/.exec(shell("dumpsys","package",pkg))?.[0];
    const server = await change({op:"enable",address:"127.0.0.1"});
    port = Number(server.address!.split(":")[1]);
    await new Promise<void>((ok,fail)=>tunnel.once("error",fail).listen(47862,"127.0.0.1",ok));
    const link = (await change({op:"invite"})).invitation!.link.replace(server.address!, "10.0.2.2:47862");
    shell("am","start","-a","android.intent.action.VIEW","-d",link,"-n",pkg+"/.MainActivity");
    await tap("请求配对");
    await expect.poll(async()=> (await studio.api<DeviceState>("GET","/api/devices")).pending?.name,{timeout:16000}).toBeTruthy();
    let check = "";
    await expect.poll(()=>check = /text="([A-F0-9]{8})"/.exec(view())?.[1]||"",{timeout:16000}).not.toBe("");
    shot("confirm");
    const pending = (await studio.api<DeviceState>("GET","/api/devices")).pending!;
    await change({op:"allow",id:pending.id,check,grant:{profileId:"codex-mock",workspaceId:ws.id,rights:["send","create","approve","stop","files"]}});
    if(oldClient) {
      await expect.poll(()=>view().includes("梳理任务看板的筛选条件"),{timeout:20000}).toBe(true);
      expect(adb("install","--no-incremental","-r",join(studioRoot,"release","Studio-Remote-0.3.1-debug.apk")).toString()).toContain("Success");
      shell("am","start","-n",pkg+"/.MainActivity");
    }
    const seen = async (part:string) => {
      let last="";
      try { await expect.poll(()=>{last=view();return last.includes(part);},{timeout:35000,message:"手机未显示 "+part}).toBe(true); }
      catch(error){writeFileSync(join(dir,"automation-stop.xml"),last);throw error;}
    };
    await seen("工作台");
    await seen("梳理任务看板的筛选条件");
    const more=process.env.STUDIO_DIRECT_LEGACY!=="1";
    if (more) {
      await change({op:"edit",id:pending.id,grant:{profileId:"codex-mock",workspaceId:ws.id,rights:["send","create","approve","stop","files","details","documents","manage",...mobile||transfer?["source","upload","screen","reading"]:[]]}});
      await seen("保留项目和状态");
    }
    if(more&&process.env.STUDIO_DIRECT_V3==="1"){
      const qa=await studio.api<Workspace>("POST","/api/workspaces",{path:studio.workspace("PhoneQA")});
      const design=await studio.api<Workspace>("POST","/api/workspaces",{path:studio.workspace("PhoneDesign")});
      const topic=await studio.api<{id:string}>("POST","/api/topics",{title:"手机协作验收",workspaceIds:[ws.id,qa.id,design.id]});
      await studio.api("POST","/api/tasks",{title:"检查手机页面",workspaceId:qa.id,topicId:topic.id});
      await studio.api("POST","/api/bots",{name:"手机验收助手",workspaceId:qa.id,enabled:true,profileId:"codex-mock",memory:"",purpose:"验证手机和电脑之间的工作任务。"});
      await tap("项目");await seen("指定项目");
      expect(view()).not.toContain("PhoneDesign");shot("limited");
      await change({op:"edit",id:pending.id,personalConfirmed:true,grant:{mode:"personal",profileId:"codex-mock",workspaceId:ws.id,
        rights:["send","create","approve","stop","files","details","documents","manage","dispatch","configureBots","organize","reviewWork"]}});
      await seen("PhoneDesign");await seen("PhoneQA");shot("projects");
      await tap("PhoneQA");await seen("检查手机页面");shot("project");
      await tap("返回");await tap("专题");await seen("手机协作验收");shot("topics");
      await tap("手机协作验收");await seen("专题任务");shot("topic");
      await tap("新建专题会话");await tap("描述要做的任务");shell("input","text","Topic-message");
      shell("input","keyevent","KEYCODE_BACK");await tap("发送");await seen("Topic-message");await seen("设备已连接");shot("topic-chat");
      await tap("返回");await tap("返回");await tap("机器人");await seen("手机验收助手");shot("bots");
      await tap("手机验收助手");await seen("验证手机和电脑之间");shot("bot");
      await tap("主聊天");await tap("描述要做的任务");shell("input","text","Bot-message");
      shell("input","keyevent","KEYCODE_BACK");await tap("发送给机器人");await seen("Bot-message");await seen("设备已连接");shot("bot-chat");
      await tap("返回");await tap("返回");await tap("工作台");await seen("最近任务");
    }
    if(focus){
      // A permission edit deliberately resets the baseline. Wait for the new scope before creating the alert.
      await studio.api("POST","/api/tasks",{title:"Focus-baseline",workspaceId:ws.id});
      await tap("刷新");await seen("Focus-baseline");
      // The target did not exist in the cached directory. The notification must select its session.
      shell("input","keyevent","KEYCODE_HOME");
      await studio.api("POST","/api/tasks",{title:"Focus-jump",workspaceId:ws.id,firstSession:{profileId:"codex-mock",text:"Focus-jump"}});
      const notification=()=>shell("dumpsys","notification","--noredact").includes("本轮结束 · Focus-jump");
      await expect.poll(notification,{timeout:55000}).toBe(true);
      shell("cmd","statusbar","expand-notifications");
      let bounds:RegExpExecArray|null=null;
      await expect.poll(()=>{
        const row=view().split("<node ").find(x=>x.includes("本轮结束 · Focus-jump"));
        bounds=row?/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(row):null;
        return !!bounds;
      },{timeout:12000}).toBe(true);
      shot("notification");
      const [x,y,w,h]=(bounds! as RegExpExecArray).slice(1).map(Number);
      shell("input","tap",String(Math.floor((x!+w!)/2)),String(Math.floor((y!+h!)/2)));
      await seen("Focus-jump");await seen("会话操作");await seen("设备已连接");shot("notification-chat");
      await tap("返回");await tap("返回");await seen("最近任务");
      if(focus5){
        if(process.env.STUDIO_DIRECT_INLINE==="1"){
          shell("input","keyevent","KEYCODE_HOME");
          await studio.api("POST","/api/tasks",{title:"Focus-inline",workspaceId:ws.id,firstSession:{profileId:"codex-mock",text:"Focus-inline-test"}});
          await expect.poll(()=>shell("dumpsys","notification","--noredact").includes("填写测试代号"),{timeout:40000}).toBe(true);
          shell("cmd","statusbar","expand-notifications");
          const hit=async(pattern:RegExp)=>{
            let bounds:number[]=[];
            await expect.poll(()=>{
              const row=view().split("<node ").find(x=>pattern.test(x)&&x.includes('package="com.android.systemui"'));
              bounds=row?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)?.slice(1).map(Number)??[];
              return bounds.length===4;
            },{timeout:15000}).toBe(true);
            shell("input","tap",String(Math.floor((bounds[0]!+bounds[2]!)/2)),String(Math.floor((bounds[1]!+bounds[3]!)/2)));
          };
          await seen("填写测试代号");shot("quick-reply");
          await hit(/text="回复"/);
          await seen("回答这个问题");
          shell("input","text","inline-ok");
          await seen("inline-ok");shot("quick-send");
          await hit(/resource-id="[^"]*remote_input_send"|content-desc="(Send|发送)"/i);
          await expect.poll(()=>received,{timeout:30000}).toBe(true);
          shell("cmd","statusbar","collapse");
        }
        expect(shell("dumpsys","appwidget")).toContain("dev.amo.studio.direct.FocusWidget");
        shell("am","start","-a","dev.amo.WIDGET","-n",pkg+"/.MainActivity");
        await seen("最近结束");await seen("Focus-jump");
        if(received){await seen("Focus-inline");await seen("最近结束");}
        shot("focus");
        await tap("通知中心");await seen("本轮结束 · Focus-jump");shot("inbox");
        if(received)expect(view().match(/等待回复 · Focus-inline/g)).toHaveLength(1);
        await tap("返回");await tap("提醒设置");await seen("按手机本地时间静音");shot("options");
        await tap("返回");await tap("返回");await seen("最近任务");
      }
    }
    shot("tasks");
    if(mobile){
      await tap("源码");await seen("report.md");shot("browser");
      await tap("report.md");await seen("文件预览成功");shot("code");
      await tap("关闭");
      await tap("全文搜索");await tap("描述要做的任务");shell("input","text","Focus");
      if(shell("dumpsys","input_method").includes("mInputShown=true"))shell("input","keyevent","KEYCODE_BACK");
      await tap("查找");await seen("Focus-jump");shot("search");
      await tap("关闭");
    }
    await tap("新建任务");
    const tune=process.env.STUDIO_DIRECT_MODELS==="1";
    if(tune){
      await seen("默认 · 高");shot("create");
      await tap("默认 · 高");await seen("低");shot("efforts");
      await tap("低");
    }
    await tap("描述要做的任务");
    shell("input","text","Android-smoke");
    shell("input","keyevent","KEYCODE_BACK");
    await tap("发送");
    await seen("已收到手机发来的消息");
    shot("conversation");
    if(transfer){
      const file="amo-mobile-test.png";
      adb("push",join(studioRoot,"packages/app/assets/icon.png"),"/sdcard/Download/"+file);
      shell("am","broadcast","-a","android.intent.action.MEDIA_SCANNER_SCAN_FILE","-d","file:///sdcard/Download/"+file);
      const uri=()=>shell("content","query","--uri","content://media/external/images/media","--projection","_id:_display_name").match(/_id=(\d+), _display_name=amo-mobile-test\.png/)?.[1];
      await expect.poll(uri,{timeout:10000}).toBeDefined();
      await tap("附件与快捷指令");await tap("选择图片或文件");
      const item = () => view().split("<node ").find(x=>x.includes('documentsui')&&x.includes(file))?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
      let hit:ReturnType<typeof item>;
      await expect.poll(()=>!!(hit=item()),{timeout:15000}).toBe(true);
      const [left,top,right,bottom]=hit!.slice(1).map(Number);
      shell("input","tap",String(Math.floor((left!+right!)/2)),String(Math.floor((top!+bottom!)/2)));
      await seen(file+" · 移除");shot("image-ready");
      await tap("发送");await seen("查看图片 1");shot("image-sent");await tap("查看图片 1");
      await seen("会话文件 · 只读");
      await expect.poll(()=>{
        const xml=view();
        writeFileSync(join(dir,"image-preview.xml"),xml);
        return xml.includes("会话文件 · 只读")&&!xml.includes("正在读取")&&!xml.includes("连接失败")&&xml.split("<node ").some(row=>row.includes("图片 1")&&row.includes('class="android.widget.Image'));
      },{timeout:18000}).toBe(true);
      shot("image-open");
      return;
    }
    if(mobile){
      await tap("附件与快捷指令");await seen("语音输入");shot("quick-input");
      await tap("继续执行");await seen("继续执行");
      shell("am","start","-n",pkg+"/.MainActivity","-a","android.intent.action.SEND","-t","text/plain","--es","android.intent.extra.TEXT","shared-mobile");
      // A running WebView can retain its previous accessibility tree until the next user gesture.
      await tap("附件与快捷指令");await tap("导入分享");await seen("shared-mobile");shot("share");
      await tap("发送");await seen("已收到手机分享的文字");shot("share-sent");
      await tap("会话操作");await tap("执行时间线");await seen("收到消息");shot("timeline");await tap("关闭");
    }
    if(tune){
      const state=()=>studio.api<import("@amo-studio/protocol").StateSnapshot>("GET","/api/state");
      const current=async()=>{const s=await state();return s.sessions.find(m=>m.taskId===s.tasks.find(t=>t.title==="Android-smoke")?.id);};
      await expect.poll(async()=>(await current())?.options.effort).toBe("low");
      await expect.poll(async()=>(await current())?.status).toBe("idle");
      await tap("调整模型与推理强度");await seen("保存模型设置");await seen("低");shot("edit");
      await tap("低");await tap("高");await tap("保存模型设置");
      await expect.poll(async()=>(await current())?.options.effort,{timeout:15000}).toBe("high");
      await seen("mock-model · 高");shot("changed");
    }
    if(more){
      await tap("会话操作");await tap("会话文件");await tap("report.md");
      await seen("文件预览成功");shot("file");
      shell("input","keyevent","KEYCODE_BACK");
      await expect.poll(()=>view().includes("会话文件 · 只读")).toBe(false);
      await tap("交互示例");
      await tap("打开离线 HTML 预览");await seen("独立预览成功");shot("html");
      await tap("关闭离线预览");
      await seen("打开离线 HTML 预览");
      await tap("返回");
      await expect.poll(()=>view().includes("会话文件 · 只读")).toBe(false);
    }
    await seen("会话操作");
    await tap("描述要做的任务");
    shell("input","text","keep-draft");
    await seen("keep-draft");
    // On hardware-keyboard AVDs Back can leave the chat entirely.
    if(shell("dumpsys","input_method").includes("mInputShown=true"))shell("input","keyevent","KEYCODE_BACK");
    if(focus){
      const canSend=()=>view().split("<node ").find(row=>row.includes('text="发送"')||row.includes('content-desc="发送"'))?.includes('enabled="true"');
      offline=true;
      await seen("重新连接");await seen("keep-draft");
      await expect.poll(canSend).toBe(false);
      shot("offline");
      offline=false;
      await expect.poll(()=>!view().includes("重新连接"),{timeout:40000}).toBe(true);
      await seen("keep-draft");await expect.poll(canSend).toBe(true);shot("reconnected");
    }
    shell("am","force-stop",pkg);
    shell("am","start","-n",pkg+"/.MainActivity");
    await seen("Android-smoke");
    await seen("keep-draft");
    await tap("返回");await seen("任务详情");shot("sessions");
    await tap("返回");await tap("设置");await seen("外观与阅读");shot("settings");
    await tap("浅色");await new Promise(resolve=>setTimeout(resolve,350));shot("light");
    await tap("深色");
    if(more && process.env.AMO_E2E_APP) {
      shell("input","swipe","342","1240","342","380","400");
      await tap("检查更新");await seen("检查版本");
      if(view().includes("GitHub 更新渠道")){
        await tap("GitHub");
        shell("input","keyevent","KEYCODE_DPAD_DOWN");
        shell("input","keyevent","KEYCODE_ENTER");
        await expect.poll(()=>view().includes("GitHub 更新渠道")).toBe(false);
      }
      await tap("检查版本");await seen("已经是此电脑提供的最新版本");shot("version");
      await tap("关闭");
      shell("input","swipe","342","300","342","1290","400");
    }
    await tap("我的电脑");await seen("最近同步");shot("devices");
    if(more) {
      await tap("更改电脑地址");await tap("验证并保存");await seen("最近同步");
    }
    await tap("返回");await tap("工作台");
    if(mobile&&process.env.STUDIO_DIRECT_BALL==="1"){
      shell("am","start","-a","dev.amo.WIDGET","-n",pkg+"/.MainActivity");
      await tap("提醒设置");shell("input","swipe","540","1830","540","780","470");
      await seen("显示 Focus 悬浮球");shot("overlay-settings");
      await tap("没有待办或运行任务时隐藏");await tap("显示 Focus 悬浮球");
      shell("input","keyevent","KEYCODE_HOME");
      // Non-focusable overlays are not part of the launcher's accessibility tree.
      const frame=()=>{
        const row=shell("dumpsys","window","windows").split("package="+pkg+" appop=SYSTEM_ALERT_WINDOW")[1]?.split("Window #")[0];
        if(!row?.includes("isVisible=true"))return;
        return / frame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(row)?.slice(1).map(Number);
      };
      await expect.poll(frame,{timeout:15000}).toBeDefined();
      const bubble=frame()!;
      shell("input","tap",String(bubble[0]!+55),String(bubble[1]!+55));
      await expect.poll(()=>{const rect=frame();return rect&&rect[3]!-rect[1]!;}).toBeGreaterThan(bubble[3]!-bubble[1]!+120);
      const expanded=frame()!;
      shell("input","tap",String(expanded[0]!+100),String(expanded[3]!-60));
      await seen("最近结束");shot("ball-open");
      await tap("返回");
    }
    await change({op:"revoke",id:pending.id});
    await seen("已撤销");
  } catch(error) {
    shot("test-stop");
    throw error;
  } finally { tunnel.close(); await studio.close(); }
});

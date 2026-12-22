import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Session, SessionItem, StudioBot } from "@amo-studio/protocol";
import { launchStudio, screenshot, settlePaint, studioRoot, type Studio } from "../support/studio.js";

async function scene(s:Studio) {
  const {page,app}=s;
  const bot=await s.api<StudioBot>("POST","/api/bots",{name:"薄荷",purpose:"检查设计",memory:"",profileId:"codex-mock",avatar:"mascot:B1",workspaceId:null,enabled:true});
  const source=page.getByTestId("bots-nav").getByRole("button",{name:bot.name,exact:true});
  const preview=await page.evaluate(()=>{
    const c=document.createElement("canvas"); c.width=860;c.height=520;
    const g=c.getContext("2d")!;
    g.fillStyle="#eae8dd";g.fillRect(0,0,860,520);g.fillStyle="#1d5044";g.fillRect(26,26,808,468);
    g.fillStyle="#ceef98";g.beginPath();g.arc(648,268,144,0,Math.PI*2);g.fill();
    g.fillStyle="#1d5044";g.beginPath();g.arc(692,220,120,0,Math.PI*2);g.fill();
    g.fillStyle="#ffffff";g.font="bold 31px sans-serif";g.fillText("Garden   /   01",74,108);
    g.font="bold 68px Microsoft YaHei";g.fillText("深色主题",72,255);
    g.font="30px Microsoft YaHei";g.fillText("界面设计 · 测试素材",74,340);
    return c.toDataURL();
  });
  const mock=(kind:string,title:string,extra:{path?:string;url?:string}={})=>app.evaluate((_,clip)=>{
    Object.assign(globalThis,{__amoOutside:clip});
  },{kind,title,preview,...extra});
  async function start(){
    await source.hover();await page.mouse.down();await page.mouse.move(520,280,{steps:6});
  }
  const beyond=async()=>{await start();await page.mouse.move(-35,280,{steps:5});};
  async function wheel(label:"桌面助手"|"窗外取材") {
    await start();
    await page.mouse.down({button:"right"});
    const rect = await page.locator(".bot-wheel-label").filter({hasText:label}).boundingBox();
    if (!rect) throw new Error("没有找到轮盘选项 "+label);
    await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
    await expect(page.locator(".bot-wheel-hub strong")).toHaveText(label);
    await page.mouse.up({button:"right"});
    await page.mouse.up();
  }
  const desktop=async()=>{
    await expect.poll(()=>app.windows().some(w=>w.url().includes("#bot-desktop?"))).toBe(true);
    const win=app.windows().find(w=>w.url().includes("#bot-desktop?"))!;
    await expect(win.getByTestId("bot-desktop-draft")).toBeVisible();
    return {win,field:win.getByLabel("向桌面助手提问"),card:win.getByTestId("outside-card"),shot:(name:string)=>screenshot(app,"studio","outside-"+name,win,"bot-desktop")};
  };
  const overlays=()=>app.windows().filter(w=>w.url().startsWith("data:text/html"));
  return {bot,start,beyond,mock,desktop,overlays,source,wheel,preview};
}

test("96 移入轮盘截图立即显示紫色遮罩，等下一次左键框选，可取消、重选和追加", async () => {
  const s = await launchStudio();
  try {
    const { page, app } = s;
    const { bot, start, mock, desktop, overlays, preview } = await scene(s);
    const chats = () => s.api<Session[]>("GET", "/api/bots/"+bot.id+"/chats");
    async function pick(hide=false,shot=false) {
      const before = app.windows().filter(w=>w.url().includes("#bot-desktop?")).length;
      await start();
      await expect(page.locator(".bot-flight-keys")).toContainText("右键轮盘");
      await page.keyboard.press("Alt");
      await expect(page.locator("html")).toHaveAttribute("data-drag-bot","");
      await page.mouse.down({button:"right"});
      const option = page.locator(".bot-wheel-label").filter({hasText:"框选截图"});
      await expect(option).toBeVisible();
      if (shot) await screenshot(app,"studio","outside-region-wheel",page);
      await settlePaint(page);
      const rect = (await option.boundingBox())!;
      if (hide) await page.keyboard.down("Shift");
      await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
      // Neither button has been released yet. Entering the sector is sufficient.
      await expect.poll(()=>overlays().length).toBe(1);
      const picker = overlays()[0]!;
      await expect(picker.locator("section")).toContainText("按住左键拖动选择区域");
      await expect(picker.locator("body")).toHaveClass("active");
      await expect(page.locator("[data-drag-bot], .bot-wheel-root, .bot-drag-preview")).toHaveCount(0);
      if (hide) {
        await page.mouse.up();
        await page.mouse.up({button:"right"});
      } else {
        await page.mouse.up({button:"right"});
        await page.mouse.up();
      }
      if (hide) await page.keyboard.up("Shift");
      await picker.evaluate(()=>{
        for (const button of [2,0]) window.dispatchEvent(new PointerEvent("pointerup",{button,clientX:142,clientY:240}));
        window.dispatchEvent(new MouseEvent("contextmenu",{button:2}));
      });
      await picker.mouse.move(760,110);
      await expect(picker.locator("div")).toHaveClass("empty");
      await expect(picker.locator("output")).toBeHidden();
      expect(app.windows().filter(w=>w.url().includes("#bot-desktop?"))).toHaveLength(before);
      return picker;
    }
    async function closed(picker:Page, action:()=>Promise<void>) {
      await action().catch(e=>{if(!picker.isClosed()) throw e;});
      await expect.poll(()=>overlays().length).toBe(0);
    }
    const escaped = await pick(true,true);
    await closed(escaped,()=>escaped.keyboard.down("Escape"));
    const dismissed = await pick();
    await closed(dismissed,()=>dismissed.mouse.down({button:"right"}));
    const picker = await pick();
    const overlay = await app.browserWindow(picker);
    await picker.emulateMedia({reducedMotion:"no-preference"});
    await expect(picker.locator("body")).toHaveCSS("animation-duration","0.2s");
    const fade = await picker.evaluate(()=>{
      const el = document.body;
      el.classList.remove("active");
      void el.offsetWidth;
      el.classList.add("active");
      const animation = el.getAnimations()[0]!;
      animation.pause();
      const samples = [0,50,100,150,200].map(t=>{
        animation.currentTime=t;
        return Number(getComputedStyle(el).opacity);
      });
      animation.finish();
      return samples;
    });
    expect(fade[0]).toBe(0);
    expect(fade[4]).toBe(1);
    expect(fade.slice(1).every((opacity,i)=>opacity>fade[i]!)).toBe(true);
    await expect(picker.locator("body")).toHaveCSS("opacity","1");
    await settlePaint(picker);
    const ready = await overlay.evaluate(async win=>(await win.webContents.capturePage()).toPNG().toString("base64"));
    await picker.mouse.click(230,120);
    await expect(picker.locator("section")).toContainText("选区太小");
    await picker.mouse.move(490,380);
    await picker.mouse.down();
    await picker.mouse.move(50,160,{steps:8});
    await expect(picker.locator("output")).toHaveText("440 × 220");
    await expect.poll(()=>overlay.evaluate(win=>win.getContentSize())).toEqual([860,520]);
    await settlePaint(picker);
    const png = await overlay.evaluate(async win=>(await win.webContents.capturePage()).toPNG().toString("base64"));
    // Check the actual outline pixels before compositing on the mock desktop for review.
    const shotData = await page.evaluate(async ([background,outline,ready])=>{
      const base=new Image(), lines=new Image(), waiting=new Image();
      base.src=background; lines.src="data:image/png;base64,"+outline;
      waiting.src="data:image/png;base64,"+ready;
      await Promise.all([base.decode(),lines.decode(),waiting.decode()]);
      const c=document.createElement("canvas"); c.width=860;c.height=520;
      const ctx=c.getContext("2d")!;
      ctx.drawImage(lines,0,0,860,520);
      const alpha=(x:number,y:number)=>ctx.getImageData(x,y,1,1).data[3];
      const samples=[alpha(200,200),alpha(20,120),alpha(49,210)];
      ctx.drawImage(base,0,0);
      ctx.drawImage(waiting,0,0,860,520);
      const armed=c.toDataURL().split(",")[1]!;
      ctx.drawImage(base,0,0);
      ctx.drawImage(lines,0,0,860,520);
      return {samples,armed,png:c.toDataURL().split(",")[1]!};
    },[preview,png,ready] as const);
    expect(shotData.samples[0]).toBe(0);
    expect(shotData.samples[1]).toBeGreaterThan(45);
    expect(shotData.samples[1]).toBeLessThan(90);
    expect(shotData.samples[2]).toBe(255);
    writeFileSync(join(studioRoot,"screenshots/studio/outside-region-ready.png"),Buffer.from(shotData.armed,"base64"));
    writeFileSync(join(studioRoot,"screenshots/studio/outside-region.png"),Buffer.from(shotData.png,"base64"));
    // No screen data existed when the wheel opened. Only the frame at release can supply the crop.
    await mock("window","测试屏幕");
    await closed(picker,()=>picker.mouse.up());
    const { win, field, shot } = await desktop();
    const images = win.locator('.robot-desktop-files [data-state="ready"] img');
    await expect(images).toHaveCount(1);
    await expect(images).toHaveJSProperty("naturalWidth",440);
    await expect(images).toHaveJSProperty("naturalHeight",220);
    expect(await images.evaluate((image:HTMLImageElement)=>{
      const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!;
      ctx.drawImage(image,0,0);
      return Array.from(ctx.getImageData(0,0,1,1).data);
    })).toEqual([29,80,68,255]);
    await expect(field).toHaveValue(/请分析截图/);
    await shot("region-draft");
    await field.fill("对比两张图");
    const next = await pick();
    await next.mouse.move(500,100);
    await next.mouse.down();
    await next.mouse.move(820,420);
    await closed(next,()=>next.mouse.up());
    await expect(images.last()).toHaveJSProperty("naturalWidth",320);
    await expect(images).toHaveCount(2);
    await expect(field).toHaveValue("对比两张图");
    expect(await chats()).toHaveLength(0);
    await win.getByRole("button",{name:"发送到新聊天"}).click();
    await expect(win.getByRole("button",{name:"打开聊天"})).toBeVisible();
    const rows = await chats();
    expect(rows).toHaveLength(1);
    const items = await s.api<SessionItem[]>("GET","/api/sessions/"+rows[0]!.id+"/items");
    const question = items.find(item=>item.type==="user");
    expect(question?.images).toHaveLength(2);
    expect(question?.text).toContain("对比两张图");
  } finally { await s.close(); }
});

// Hold encoding before useAttachments sees any upload. The desktop must already block sending.
async function holdEncoder(win: Page) {
  await win.evaluate(() => {
    const native = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      HTMLCanvasElement.prototype.toBlob = native;
      window.addEventListener("resume-test-encoder", () => native.call(this, callback, type, quality), { once: true });
    };
  });
  return async () => {
    await expect(win.getByRole("button", { name: "正在准备素材…" })).toBeDisabled();
    await win.evaluate(() => window.dispatchEvent(new Event("resume-test-encoder")));
  };
}

test("96 holds a send through encoding, cancels discarded crops and preserves the draft across a failed reconnect", async () => {
  const s = await launchStudio();
  try {
    const { page } = s;
    const { mock, beyond, desktop, bot } = await scene(s);
    const sockets: WebSocketRoute[] = [];
    await page.context().routeWebSocket(/\/api\/events\?/, ws => { sockets.push(ws); ws.connectToServer(); });
    await mock("image", "贴图草稿");
    await beyond(); await page.mouse.up();
    const { win, card, field, shot } = await desktop();
    await field.fill("请检查这张图");
    const encode = await holdEncoder(win);
    await card.getByText("加入画面").click();
    await card.getByText("丢弃").click();
    await encode();
    await expect(win.getByRole("button", { name: "发送到新聊天" })).toBeEnabled();
    await expect(win.locator(".robot-desktop-files > div")).toHaveCount(0);
    await beyond(); await page.mouse.up();
    const again = await holdEncoder(win);
    await card.getByText("加入画面").click();
    await again();
    await expect(win.locator('[data-state="ready"]')).toHaveCount(1);
    await field.fill("包含附件的未发送草稿");
    await beyond(); await page.mouse.up();
    await expect(card).toContainText("贴图草稿");
    let failed = false;
    await win.route("**/api/state*", async route => { failed = true; await route.abort(); });
    await sockets.at(-1)!.close();
    await expect.poll(() => failed, { timeout: 10_000 }).toBe(true);
    await expect(field).toBeDisabled();
    await expect(field).toHaveValue("包含附件的未发送草稿");
    await win.getByRole("alert").scrollIntoViewIfNeeded();
    await shot("reconnect");
    await win.unroute("**/api/state*");
    await expect(field).toBeEnabled({ timeout: 10_000 });
    await expect(field).toHaveValue("包含附件的未发送草稿");
    await expect(card).toContainText("贴图草稿");
    await expect(win.locator('[data-state="ready"]')).toHaveCount(1);
    expect(await s.api("GET", "/api/bots/" + bot.id + "/chats")).toHaveLength(0);
  } finally { await s.close(); }
});

async function sampleMovie(page: Page) {
  return page.evaluate(async()=>{
    const c=document.createElement("canvas");c.width=480;c.height=270;
    const g=c.getContext("2d")!;
    const stream=c.captureStream(15);
    const recorder=new MediaRecorder(stream,{mimeType:"video/webm"}),chunks:Blob[]=[];
    const done=new Promise<void>(resolve=>recorder.onstop=()=>resolve());
    recorder.ondataavailable=e=>chunks.push(e.data);recorder.start();
    for(let i=0;i<24;i++){
      g.fillStyle="#152139";g.fillRect(0,0,480,270);g.fillStyle="#56e8c5";
      g.beginPath();g.arc(60+i*14,125,40,0,Math.PI*2);g.fill();
      g.font="bold 22px sans-serif";g.fillText("Garden    /    "+i,25,235);
      await new Promise(r=>setTimeout(r,70));
    }
    recorder.stop();await done;stream.getTracks().forEach(track=>track.stop());
    return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
  });
}

test("98 file selection, drops and paste queue every movie without adding implicit path references", async () => {
  const s = await launchStudio();
  try {
    const { wheel, desktop } = await scene(s);
    await wheel("桌面助手");
    const { win, field, shot } = await desktop();
    const paths = ["第一段.webm", "第二段.webm", "说明.txt"].map(name => join(s.root, name));
    const bytes = Buffer.from(await sampleMovie(s.page));
    for (const path of paths) writeFileSync(path, path.endsWith(".webm") ? bytes : "测试说明");
    await win.locator('input[type="file"]').setInputFiles(paths);
    const player = win.getByTestId("outside-video");
    await expect(player.locator("strong")).toHaveText("第一段.webm");
    await expect(win.locator(".robot-desktop-files > div")).toHaveCount(1);
    await expect(win.locator(".robot-desktop-files")).toContainText("说明.txt");
    await expect(player.getByText("加入当前帧")).toBeEnabled();
    await shot("queue");
    for (const kind of ["paste", "drop"]) {
      await field.evaluate((el, kind) => {
        const data = new DataTransfer();
        data.items.add(new File(["sample"], kind + ".mp4", { type: "video/mp4" }));
        data.setData("text/plain", "不应自动插入的路径");
        el.dispatchEvent(kind === "drop" ? new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true })
          : new ClipboardEvent(kind, { clipboardData: data, bubbles: true, cancelable: true }));
      }, kind);
    }
    for (const name of ["第一段.webm", "第二段.webm", "paste.mp4", "drop.mp4"]) {
      await expect(player.locator("strong")).toHaveText(name);
      if (name.endsWith(".webm")) await expect(player.getByText("加入当前帧")).toBeEnabled();
      await player.getByLabel("关闭视频预览").click();
    }
    await expect(player).toHaveCount(0);
    await expect(field).toHaveValue("");
    await expect(win.locator(".robot-desktop-files > div")).toHaveCount(1);
  } finally { await s.close(); }
});

test("94 and 96 are independent switches, no capture when disabled and no draft on cancellation",async()=>{
  const s=await launchStudio();
  try {
    const {page}=s;
    const {source,mock,beyond,desktop,overlays}=await scene(s);
    const toggle=async(name:string)=>{
      await source.click({button:"right"}); await page.getByText("机器人工位…",{exact:true}).click();
      await page.getByTestId("bot-action").getByRole("button",{name:"设置",exact:true}).click();
      await page.getByTestId("bot-action").getByText("拖拽与取材",{exact:true}).click();
      await page.locator(".lab-switches label").filter({hasText:name}).click();
      await page.keyboard.press("Escape");
    };
    await toggle("窗外取材");
    await beyond();await expect(page.locator(".bot-flight-keys")).not.toContainText("截图");
    await page.mouse.up();
    expect(overlays()).toHaveLength(0);
    expect(s.app.windows().some(w=>w.url().includes("#bot-desktop?"))).toBe(false);
    await toggle("窗外取材");await toggle("贴图取景");
    await mock("web","Garden",{url:"https://example.org/garden"});
    await source.hover();await page.mouse.down();await page.mouse.move(520,280);
    await page.mouse.down({button:"right"});
    await expect(page.locator(".bot-wheel-root")).toBeVisible();
    await expect(page.locator(".bot-wheel-root")).not.toContainText("截图");
    await page.mouse.up({button:"right"});await page.keyboard.press("Escape");await page.mouse.up();
    await beyond();await page.mouse.up();
    const {win,card,field}=await desktop();
    await expect(card).toContainText("Garden");await expect(card.locator("img")).toHaveCount(0);
    await expect(card.getByText("引用网页")).toBeVisible();
    await card.getByText("丢弃").click();await expect(field).toHaveValue("");
    await expect(win.locator(".robot-desktop-files > div")).toHaveCount(0);
  } finally {await s.close();}
});

test("94 leave, re-enter and cancel without a draft; 95 webpage, 96 crop, 97 local path keep one draft",async()=>{
  const s=await launchStudio();
  try {
    const {page,app}=s;
    const {bot,beyond,mock,desktop,overlays}=await scene(s);
    await beyond();
    await expect.poll(()=>overlays().length).toBe(1);
    await page.mouse.move(520,280);
    await expect.poll(()=>overlays().length).toBe(0);
    await page.mouse.move(-40,280);
    await page.keyboard.press("Escape");await page.mouse.up();
    await expect.poll(()=>overlays().length).toBe(0);
    expect(app.windows().some(w=>w.url().includes("#bot-desktop?"))).toBe(false);
    await mock("web","Garden · 主题设计",{url:"https://example.com/garden"});
    await beyond();await page.mouse.up();
    const {win,card,shot,field}=await desktop();
    await expect(card).toContainText("网页 · 本机预览");await expect(field).toHaveValue("");
    await shot("web");await card.getByText("引用网页").click();
    await expect(field).toHaveValue(/example.com/);
    await card.getByText("丢弃").click();
    await mock("image","贴图 · Garden");await beyond();await page.mouse.up();
    await expect(card).toContainText("贴图 · Garden");
    const r=(await card.locator("img").boundingBox())!;
    await win.mouse.move(r.x+10,r.y+9);await win.mouse.down();
    await win.mouse.move(r.x+r.width*.55,r.y+r.height*.83,{steps:10});await win.mouse.up();
    await shot("crop");await card.getByText("加入选区").click();
    await expect(win.locator('[data-state="ready"]')).toHaveCount(1);
    expect(await win.locator('.robot-desktop-files img').evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBeLessThan(500);
    await mock("file","主题说明.txt",{path:join(s.root,"主题说明.txt")});await beyond();await page.mouse.up();
    await expect(card).toContainText("本机文件 · 本机预览");await shot("path");await card.getByText("引用路径").click();
    await expect(win.locator(".robot-desktop-files")).toContainText("主题说明.txt");
    await expect(field).toHaveValue(/example.com/);
    expect(app.windows().filter(w=>w.url().includes("#bot-desktop?"))).toHaveLength(1);
    expect(await s.api("GET","/api/bots/"+bot.id+"/chats")).toHaveLength(0);
  } finally { await s.close(); }
});

test("94 pickup overlay handles Escape and click; 95 link drop removes query and fragment; 98 selects a real video frame",async()=>{
  const s=await launchStudio();
  try {
    const {page,app}=s;
    const {wheel,bot,mock,desktop,overlays}=await scene(s);
    const pick=async()=>{
      await wheel("窗外取材");
      await expect.poll(()=>overlays().length).toBeGreaterThan(0);
      const picker=overlays()[0]!;
      await expect(picker.locator("body")).toHaveClass("picking");
      return picker;
    };
    const cancelled=await pick();
    // The overlay can be destroyed on keydown before Playwright receives its CDP acknowledgement.
    await cancelled.keyboard.down("Escape").catch(e=>{if(!cancelled.isClosed())throw e;});
    await expect.poll(()=>overlays().length).toBe(0);
    const video = await sampleMovie(page);
    const path=join(s.root,"动画预览.webm");writeFileSync(path,Buffer.from(video));
    await mock("video","动画预览.webm",{path});
    const picker=await pick();await picker.mouse.click(182,144).catch(e=>{if(!picker.isClosed())throw e;});
    await expect.poll(()=>overlays().length).toBe(0);
    const {win,card,shot,field}=await desktop();
    await expect(card).toContainText("视频 · 本机预览");await card.getByText("打开视频选帧").click();
    const player=win.locator("video");await expect(player).toBeVisible();
    await player.evaluate(async (v:HTMLVideoElement)=>{await v.play();await new Promise(r=>setTimeout(r,620));v.pause()});
    await field.fill("请看这一帧");
    await shot("movie");
    const encode = await holdEncoder(win);
    await win.getByText("加入当前帧").click();
    await encode();
    await expect(win.locator('[data-state="ready"]')).toHaveCount(1);
    await expect(field).toHaveValue(/秒的画面/);await shot("frame");
    await win.getByLabel("关闭视频预览").click();
    await win.getByTestId("bot-desktop-draft").evaluate(el=>{
      const dataTransfer=new DataTransfer();dataTransfer.setData("text/uri-list","https://example.org/guide?session=secret#token");
      for (const type of ["dragover","drop"])el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
    });
    await expect(card).toContainText("https://example.org/guide");await expect(card).not.toContainText("secret");
    expect(await s.api("GET","/api/bots/"+bot.id+"/chats")).toHaveLength(0);
  } finally { await s.close(); }
});

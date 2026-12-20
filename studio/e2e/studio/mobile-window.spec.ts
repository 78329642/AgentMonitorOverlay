import { randomUUID } from "node:crypto";
import { expect,test } from "@playwright/test";
import type { DeviceResult,DeviceState,Workspace } from "@amo-studio/protocol";
import { launchStudio,screenshot } from "../support/studio.js";
import { selectSettingsPage } from "../support/settings.js";

test("a paired phone sees a window image only after a local preview and approval",async()=>{
  test.setTimeout(100000);
  const host=await launchStudio();
  try{
    const client=await launchStudio();
    try{
      const workspace=await host.api<Workspace>("POST","/api/workspaces",{path:host.workspace("WindowDemo")});
      const change=(body:unknown)=>host.api<DeviceState>("POST","/api/devices",body);
      await change({op:"enable",address:"127.0.0.1"});
      const invite=(await change({op:"invite"})).invitation!;
      const [peer]=(await client.api<DeviceState>("POST","/api/devices",{op:"pair",address:invite.link.split("/")[3],code:invite.code,pin:invite.link.split("/")[4],name:"测试手机"})).peers;
      const pending=(await host.api<DeviceState>("GET","/api/devices")).pending!;
      await change({op:"allow",id:pending.id,check:peer!.check,grant:{workspaceId:workspace.id,profileId:"codex-mock",rights:["screen"]}});
      const ticket=randomUUID();
      const request=(start=false)=>client.api<DeviceResult>("POST","/api/devices/command",{id:peer!.id,action:{op:"mobile",command:{type:"screen",ticket,start}}});
      expect((await request(true)).screenState).toBe("waiting");
      // Only the isolated test window is exposed by the fake source picker.
      await host.app.evaluate(async({desktopCapturer,BrowserWindow})=>{
        const thumbnail=(await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).resize({width:460});
        desktopCapturer.getSources=async()=>[{id:"window:demo",name:"验收工作台",thumbnail,appIcon:thumbnail,display_id:""}];
      });
      await host.page.getByRole("button",{name:"设置",exact:true}).click();
      const dialog=host.page.getByRole("dialog",{name:"设置"});
      await selectSettingsPage(dialog,"设备连接");
      await dialog.getByRole("button",{name:"选择窗口"}).click();
      await dialog.getByLabel("截图窗口").selectOption("window:demo");
      await expect(dialog.getByAltText("本次截图预览")).toBeVisible();
      await screenshot(host.app,"studio","mobile-window-approval",host.page);
      expect((await request()).screenState).toBe("waiting");
      await dialog.getByRole("button",{name:"发送预览图"}).click();
      await expect(dialog.getByAltText("本次截图预览")).toHaveCount(0);
      expect((await request()).image).toMatch(/^data:image\/jpeg/);
      expect((await request()).screenState).toBe("denied");
    }finally{await client.close();}
  }finally{await host.close();}
});

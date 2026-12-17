import { expect, it } from "vitest";
import { beside, outsideClip, regionArea, regionClip, regionOutline } from "./outside-view.js";

it("96 anchors at Alt on the original monitor and clamps the release to its edges",()=>{
  const display={x:-1600,y:-400,width:1600,height:1000};
  const area=regionArea({x:-800,y:100},{x:100,y:-480},display);
  expect(area).toEqual([.5,.5,1,0]);
  expect(regionClip(area,{width:2400,height:1500})).toEqual({x:1200,y:0,width:1200,height:750});
});

it("96 sizes the transparent outline to the selection and keeps its tag on screen",()=>{
  const display = {x:-1600,y:-400,width:1600,height:1000}, pixels={width:2400,height:1500};
  const start={x:-8,y:-400}, end={x:10,y:-320};
  const outline=regionOutline(start,end,display,pixels)!;
  expect(outline.bounds).toEqual({x:-112,y:-400,width:112,height:114});
  expect(outline.label).toEqual({x:0,y:86,text:"12 × 120"});
  expect(outline.box).toEqual({x:104,y:0,width:8,height:80});
  expect(regionOutline(start,start,display,pixels)).toBeUndefined();
});

it("96 maps either drag direction to the captured pixels, including the last row and column",()=>{
  const frame={width:2401,height:1500};
  expect(regionClip([1,1,.25,.5],frame)).toEqual({x:600,y:750,width:1801,height:750});
  expect(regionClip([.25,.5,1,1],frame)).toEqual(regionClip([1,1,.25,.5],frame));
  for (const area of [undefined,[],[0,0,0,1],[0,0,1,.0005],[0,0,1,1.01],[-1,0,1,1],[0,0,NaN,1],[0,0,"1",1]]) {
    expect(regionClip(area,frame)).toBeUndefined();
  }
});

it("96 clips to the chosen display even with negative origins and scaled pixels",()=>{
  const d={x:-1600,y:-400,width:1600,height:1000}, px={width:2400,height:1500};
  expect(outsideClip({x:-800,y:100},d,px)).toEqual({x:555,y:360,width:1290,height:780});
  expect(outsideClip({x:-1599,y:-399},d,px)).toMatchObject({x:0,y:0});
  expect(outsideClip({x:-1,y:599},d,px)).toMatchObject({x:1110,y:720});
});
it("94 puts the assistant beside the cursor within the work area",()=>{
  const area={x:1600,y:80,width:1200,height:900};
  expect(beside({x:1700,y:82},area,{width:400,height:470})).toEqual({x:1714,y:80});
  expect(beside({x:2700,y:930},area,{width:400,height:470})).toEqual({x:2286,y:510});
});

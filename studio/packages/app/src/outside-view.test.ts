import { expect, it } from "vitest";
import { beside, outsideClip } from "./outside-view.js";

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

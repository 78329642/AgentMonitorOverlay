import { networkInterfaces } from "node:os";
import { createSocket } from "node:dgram";
import { privateIP } from "./transport.js";

// Reply only on the chosen LAN. No computer names, pairing codes or grants go on the wire.
export function discover(ip:string,pin:string){
  const lan=Object.values(networkInterfaces()).flat().find(n=>n?.address===ip);
  const net=(address:string)=>address.split(".").map((v,i)=>Number(v)&Number(lan?.netmask.split(".")[i])).join(".");
  const socket=createSocket({type:"udp4",reuseAddr:true});
  let closed=false,window=0,count=0;
  function close(){if(!closed){closed=true;try{socket.close();}catch{ /* Bind failed. */ }}}
  socket.on("error",close);
  socket.on("message",(bytes,remote)=>{
    if(closed||!lan||net(remote.address)!==net(ip)||!privateIP(remote.address)||bytes.length!==49)return;
    const query=bytes.toString("ascii");
    if(!/^AMO-DISCOVER-050 [0-9a-f]{32}$/.test(query))return;
    if(Date.now()-window>=1000){window=Date.now();count=0;}
    if(++count<=16)socket.send("AMO-DIRECT-050 "+query.slice(-32)+" "+pin,remote.port,remote.address);
  });
  socket.bind(47862,"0.0.0.0",()=>{
    if(closed)return;
    try{socket.addMembership("239.255.47.86",ip);}catch{close();}
  });
  return close;
}

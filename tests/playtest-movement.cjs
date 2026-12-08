const assert=require('node:assert/strict');

module.exports=async function checkMovement(page){
 for(const scripted of [false,true]){
  await page.evaluate(scripted=>{
   StudioEditor.close(false);
   const g=studioNewGame('Delayed movement');g.map.workspaceScripts=[];g.map.gui=[];g.map.replicatedStorage=[];g.map.spawn=[0,3,0];StudioEditor.open(g);
   StudioEditor.pluginAddPart('Wall','Block',30,5,0,2,10,80);
   if(scripted)StudioEditor.pluginAddScript('Script','MovementServer','ServerScriptService','game.onServerEvent("MovementProbe",function(data) if data.action=="teleport" then game.teleport(-12,0,0) end end)');
   StudioEditor.startPlay();
  },scripted);
  await page.waitForFunction(()=>document.querySelector('.stPlayFrame')?.contentWindow?.__SERVER_RUNTIME__);
  const frame=page.frames().find(f=>f.url().includes('playtest=1'));
  await frame.waitForFunction(()=>NET.status==='online'&&player.onGround);
  await frame.evaluate(()=>{
   window.movementStats={corrections:[],packets:[],samples:[]};
   const reconcile=RuntimeMovement.Prediction.prototype.reconcile;
   RuntimeMovement.Prediction.prototype.reconcile=function(packet){
    const before=this.state?.pos.slice(),ok=reconcile.call(this,packet);
    if(before&&ok)movementStats.corrections.push(Math.hypot(...before.map((n,j)=>n-this.state.pos[j])));
    return ok;
   };
   NET.ws.addEventListener('message',e=>{const p=JSON.parse(e.data);if(p.t==='teamPlayer')movementStats.packets.push(p)});
   window.sampleMovement=()=>{movementStats.samples.push({t:performance.now(),p:charGroup.position.toArray()});if(movementStats.recording)requestAnimationFrame(sampleMovement)};
  });
  await frame.waitForFunction(()=>movementStats.packets.some(p=>p.ack>5)&&player.onGround);
  await frame.evaluate(()=>{movementStats.corrections=[];movementStats.packets=[];cam.yaw=0;keys.KeyD=true;movementStats.recording=true;requestAnimationFrame(sampleMovement)});
  // Reach the authoritative wall while snapshots are 160-320 ms behind input.
  await frame.waitForFunction(()=>player.pos.x>27.9);
  await frame.waitForFunction(()=>movementStats.samples.length>140);
  await frame.evaluate(()=>{keys.KeyD=false;movementStats.recording=false});
  const stats=await frame.evaluate(()=>movementStats);
  const backwards=stats.samples.slice(1).map((s,i)=>s.p[0]-stats.samples[i].p[0]);
  if(Math.min(...backwards)<=-.05||Math.max(...stats.corrections)>=.05)console.error('Delayed movement diagnostics',JSON.stringify({scripted,backwards:Math.min(...backwards),correction:Math.max(...stats.corrections),bad:stats.samples.filter((s,i)=>i&&s.p[0]-stats.samples[i-1].p[0]<-.05).slice(0,6),packets:stats.packets.slice(0,8).map(p=>({ack:p.ack,pos:p.pos,vel:p.vel}))}));
  assert.ok(Math.min(...backwards)>-.05,'Walking under latency must not repeatedly teleport backwards');
  assert.ok(Math.max(...stats.corrections)<.05,'Native and predicted movement must agree, including wall collisions: '+Math.max(...stats.corrections));
  assert.ok(stats.packets.every(p=>p.pos[0]<=28.01),'The server must enforce wall collision');
  assert.ok(stats.packets.some(p=>Number.isSafeInteger(p.ack)&&p.ack>20),'The real server must acknowledge the numbered movement stream');

  // A tap shorter than a network send interval must still jump once, and old
  // grounded snapshots must not interrupt that jump.
  await frame.waitForFunction(()=>player.onGround&&Math.abs(player.vel.x)<.01);
  await frame.evaluate(()=>{movementStats.packets=[];movementStats.corrections=[];keys.Space=true;setTimeout(()=>{keys.Space=false},12)});
  await frame.waitForFunction(()=>movementStats.packets.some(p=>p.vel[1]>20));
  await frame.waitForFunction(()=>movementStats.packets.some(p=>p.vel[1]<-10));
  await frame.waitForFunction(()=>player.onGround);
  assert.ok(await frame.evaluate(()=>Math.max(...movementStats.corrections)<.05),'Old grounded states must not cancel a predicted jump');
  await frame.waitForFunction(()=>movementStats.packets.at(-1)?.ground&&player.onGround);
  const groundY=await frame.evaluate(()=>movementStats.packets.at(-1).pos[1]);
  await frame.evaluate(()=>{
   movementStats.packets=[];
   NET.ws.send(JSON.stringify({t:'s',x:9999,y:9999,z:9999,mx:1,mz:0,inputs:[{seq:999999999,mx:1,mz:0,jump:true,dt:1000}]}));
  });
  await frame.waitForFunction(()=>movementStats.packets.length>8);
  assert.ok(await frame.evaluate(y=>movementStats.packets.every(p=>p.pos[0]<=28.01&&Math.abs(p.pos[1]-y)<.01),groundY),'Forged positions and input sequences cannot bypass server physics');
  if(scripted){
   await frame.evaluate(()=>TriancleTeamRuntime.remote('MovementProbe',{action:'teleport'}));
   await frame.waitForFunction(()=>Math.abs(player.pos.x+12)<.1);
   assert.ok(await frame.evaluate(()=>Math.abs(charGroup.position.x+12)<.2),'Real server teleports must still be applied');
  }
  await page.evaluate(()=>StudioEditor.stopPlay());
 }
 console.log('Delayed playtest checks passed with/without scripts: 160-320 ms RTT/jitter, smooth walking, wall collision, short jumps, authoritative teleports and forged movement rejection.');
};
if(require.main===module){process.env.TRIANCLE_MOVEMENT_ONLY='1';require('./team-create-browser.cjs');}

"use strict";

/* Published games and Studio previews use an authenticated Rust simulation.
   LocalScripts still run locally; Script objects run once in the server room. */
const TriancleTeamRuntime = (() => {
  let socket=null, options=null, stopped=false, reconnect=0, applying=false, connected=false, connectTimer=0;
  const rows=new Map(), ui=new Map();let lightsSignature="", outbound=[];
  let prediction=null;
  function predictedPlayer(){
    if(!prediction?.state)return;
    player.pos.fromArray(prediction.state.pos);player.vel.fromArray(prediction.state.vel);player.onGround=prediction.state.ground;
  }
  function step(dt){
    if(!prediction?.state)return false;
    const [mx,mz]=readMoveInput();player.moveX=mx;player.moveZ=mz;
    if(prediction.advance(dt,{mx,mz,jump:!!keys.Space||jumpRequested}))jumpRequested=false;
    player.prev.copy(player.pos);predictedPlayer();return true;
  }
  function render(target,dt){if(!prediction?.state)return false;target.fromArray(prediction.render(dt));return true}
  function inputs(){return prediction?prediction.takeInputs():null}
  function send(value){if(stopped)return;if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify(value));else if(outbound.length<64)outbound.push(value)}
  function event(kind,name){if(!options||applying)return;send({t:"teamEvent",kind,name:String(name??"")})}
  function hasServerScripts(){
    try{return !!options?.map&&InstanceTree.nodes(options.map).some(n=>n.class==="Script"&&!n.plugin)}catch(_){return false}
  }
  function goLocal(){
    if(stopped)return;
    stopped=true;clearTimeout(reconnect);clearTimeout(connectTimer);
    try{socket?.close()}catch(_){}
    socket=null;outbound=[];
    NET.mode="local";NET.ws=null;NET.id=null;NET.status="local";
    window.__SERVER_RUNTIME__=false;
    prediction=null;
    if(hasServerScripts())fxToast("Simulation server offline · server scripts are paused.");
  }
  function applyAction(action,persistent=false){
    if(action.userId&&action.userId!==scriptingUserId())return;
    const key=action.kind+":"+JSON.stringify(action.args?.slice(0,action.kind==="guiProp"?2:1)||[]),sig=JSON.stringify(action);
    if(persistent&&ui.get(key)===sig)return;if(persistent)ui.set(key,sig);
    if(action.kind==="remoteClient"){
      const event=JSON.stringify({kind:"remoteClient",name:action.args[0],data:action.args[1]});for(const q of CODE_QUEUES){q.push(event);if(q.length>200)q.shift()}window.dispatchEvent(new CustomEvent("triancle-client-event",{detail:{name:action.args[0],data:action.args[1]}}));return;
    }
    if(action.kind==="log"){console.log("[Triancle server]",...(action.args||[]));return}
    if(action.kind==="explosionVisual"){
      const [x,y,z,radius]=action.args;fxParticleBurst(x,y,z,"#ff9a3c",45,Math.max(3,radius),.3,.55,0);fxShakeScreen(Math.min(24,radius),.45);return;
    }
    codeAction(action.kind,...(action.args||[]));
  }
  function renameSpawned(from,to){
    const mesh=PART_MESHES.get(from),info=PART_INFO.get(from);if(!mesh)return;
    const boxes=PART_TOUCH.get(from)||[];for(const b of boxes){const index=solids.indexOf(b);if(index>=0)solids.splice(index,1)}
    PART_MESHES.delete(from);PART_INFO.delete(from);PART_TOUCH.delete(from);PART_SOLIDS.delete(from);PART_COLLIDE.delete(from);
    PART_MESHES.set(to,mesh);PART_INFO.set(to,info);PART_COLLIDE.add(to);
  }
  function applyState(packet){
    applying=true;
    try{
      CharacterRigs.update(packet.rigs);
      WorldObjectRuntime.update(packet.objects);
      applyRuntimeLighting(packet.objects?.nodes?.lighting||packet.lighting);
      for(const name of packet.inputs||[])if(!CODE_CLICK_TARGETS.has(String(name).toLowerCase()))registerCodeClick(name);
      const current=new Set();
      for(const row of packet.parts||[]){
        const name=String(row[13]||""),sig=JSON.stringify(row);current.add(name);if(rows.get(name)===sig)continue;
        if(!PART_MESHES.has(name))renameSpawned(spawnRuntimePart({shape:row[10],x:row[3],y:row[4],z:row[5],sx:row[0],sy:row[1],sz:row[2],color:"#"+(row[7]>>>0).toString(16).padStart(6,"0")}),name);
        const old=rows.get(name),prev=old?JSON.parse(old):null,mesh=PART_MESHES.get(name);
        if(!prev||[0,1,2].some(i=>prev[i]!==row[i]))setPartSize(name,row[0],row[1],row[2]);
        setPartPosition(name,row[3],row[4],row[5]);
        if(!prev||JSON.stringify(prev[6])!==JSON.stringify(row[6])){
          const r=row[6]||[1,0,0,0,1,0,0,0,1],m=new THREE.Matrix4().set(r[0],r[1],r[2],0,r[3],r[4],r[5],0,r[6],r[7],r[8],0,0,0,0,1);mesh.quaternion.setFromRotationMatrix(m);rebuildPartBoxes(name);
        }
        if(!prev||prev[7]!==row[7])setPartColour(name,"#"+(row[7]>>>0).toString(16).padStart(6,"0"));
        if(!prev||prev[8]!==row[8])setPartTransparency(name,row[8]);
        if(!prev||prev[9]!==row[9])setPartCollide(name,!!row[9]);
        if(!prev||prev[11]!==row[11])setRuntimePartMaterial(name,row[11]);
        rows.set(name,sig);
      }
      for(const name of rows.keys())if(!current.has(name)){destroyRuntimePart(name);rows.delete(name)}
      const signature=JSON.stringify(packet.lights||[]);if(lightsSignature!==signature){guiLayerMap.lights=packet.lights||[];setupRuntimeLights(guiLayerMap.lights);lightsSignature=signature;}
      for(const [name,value] of Object.entries(packet.vars||{}))if(String(scriptVar(guiLayerMap,name))!==String(value))setScriptVar(guiLayerMap,name,String(value));
      // Apply global UI before personal UI so an admin-only override stays local.
      const merged=new Map();
      for(const action of (packet.ui||[]).filter(a=>!a.userId).concat((packet.ui||[]).filter(a=>a.userId===scriptingUserId()))){
        merged.set(action.kind+":"+JSON.stringify(action.args?.slice(0,action.kind==="guiProp"?2:1)||[]),action);
      }
      for(const action of merged.values())applyAction(action,true);
      for(const action of packet.actions||[])if(!packet.ui?.some(p=>JSON.stringify(p)===JSON.stringify(action)))applyAction(action);
      prediction?.world(packet.parts||[]);
    } finally {applying=false;}
  }
  function applyPlayer(state){
    if(state.health<=0&&player.alive)killPlayer();else if(state.health>0&&!player.alive)respawn();
    if(prediction&&prediction.reconcile(state)){predictedPlayer();player.prev.copy(player.pos)}
    else if(!prediction){
      const pos=new THREE.Vector3().fromArray(state.pos),distance=pos.distanceTo(player.pos);
      if(distance>2.5){player.pos.copy(pos);player.prev.copy(pos)}
      else if(distance>.15){player.pos.lerp(pos,.3);player.prev.copy(player.pos)}
      player.onGround=state.ground;player.vel.y=state.vel[1];
    }
    localAvatar.authoritativeFacing=state.facing;
    player.health=state.health;player.maxHealth=state.maxHealth;player.ff=state.ff;
    me.avatar.group.visible=state.health>0&&!state.hidden;
    CFG.WALK_SPEED=state.speed;CFG.JUMP_POWER=state.jumpPower;CFG.GRAVITY=state.gravity;paintVitals();
  }
  async function connect(){
    if(stopped)return;
    const preview=!!options?.preview;
    let token="";
    try{const session=await getSB()?.auth.getSession();token=session?.data?.session?.access_token||""}catch(_){}
    if(stopped)return;
    if(!token){if(preview)goLocal();else fxToast("Sign in to run server scripts.");return}
    const url=CFG.TEAM_SERVER_URL||CFG.SERVER_URL||((location.protocol==="https:"?"wss://":"ws://")+location.host);
    try{socket=new WebSocket(url)}catch(_){socket=null;if(preview)goLocal();else fxToast("Can't reach the simulation server.");return}
    NET.mode="runtime";NET.ws=socket;NET.status="connecting…";
    socket.onopen=()=>{
      clearTimeout(connectTimer);
      if(preview)connectTimer=setTimeout(()=>{if(!connected)goLocal()},30000);
      send(options.teamId?{t:"teamJoin",movement:1,teamId:options.teamId,playId:options.id,token,colors:myColors,items:WEAR.mine}:
        {t:"gameJoin",movement:1,gameId:options.gameId,preview:!!options.preview,previewId:options.previewId,map:options.preview?options.map:undefined,token,colors:myColors,items:WEAR.mine});
    };
    socket.onmessage=ev=>{
      let packet;try{packet=JSON.parse(ev.data)}catch(_){return}
      if(packet.t==="teamState")applyState(packet);
      else if(packet.t==="teamPlayer")applyPlayer(packet);
      else if(packet.t==="teamError"){console.warn("[Triancle server]",packet.message);if(preview)goLocal();else{stopped=true;fxToast(packet.message)}}
      else if(packet.t==="teamLog"){console.warn("[Server script]",packet.message);fxToast("A server script failed. Check the console.")}
      else{if(packet.t==="welcome"){prediction=packet.movement===1?new RuntimeMovement.Prediction():null;prediction?.world(curGame.map?.parts||[]);clearTimeout(connectTimer);connected=true;NET.status="online";NET.lastSig="";NET.idle=1;for(const value of outbound.splice(0))send(value)}onNetMessage(packet)}
    };
    socket.onclose=()=>{clearTimeout(connectTimer);if(stopped)return;if(preview&&!connected){goLocal();return}NET.status="offline · reconnecting";NET.id=null;for(const id of Array.from(players.keys()))if(id!=="me")removePlayer(id);reconnect=setTimeout(connect,1800)};
    socket.onerror=()=>{clearTimeout(connectTimer);if(stopped)return;if(preview&&!connected)goLocal();else fxToast("Can't reach the simulation server.")};
  }
  function start(value){options=value;prediction=null;window.__SERVER_RUNTIME__=true;stopped=false;connected=false;clearTimeout(connectTimer);outbound=[];rows.clear();for(const row of curGame.map?.parts||[])if(PART_MESHES.has(row[13]))rows.set(row[13],JSON.stringify(row));connect()}
  document.addEventListener("click",e=>{if(!options)return;const el=e.target.closest('.ggObj[data-name],.ggScreen[data-name]');if(el)event("click",el.dataset.name)},true);
  document.addEventListener("mouseover",e=>{if(!options)return;const el=e.target.closest('.ggObj[data-name]');if(el&&!el.contains(e.relatedTarget))event("hover",el.dataset.name)},true);
  document.addEventListener("scroll",e=>{if(!options)return;const el=e.target.closest?.('.ggObj[data-name]');if(el)event("scroll",el.dataset.name)},true);
  window.addEventListener("pagehide",()=>{stopped=true;clearTimeout(reconnect);socket?.close()});
  return {start,event,step,render,inputs,remote:(name,data)=>{if(options&&name.length<=64&&JSON.stringify(data??null).length<=8192)send({t:"remoteEvent",name,data})},active:()=>!!options,applying:()=>applying};
})();

"use strict";

/* Broadcasts are wake-up hints; authenticated RPCs merge and save all changes.
   No participant is a host, and no browser owns the lifetime of a project. */
const StudioTeam = (() => {
  const $=id=>document.getElementById(id), M=StudioTeamModel, CLIENT=crypto.randomUUID();
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const s={user:null,name:"",sb:null,team:null,server:null,visible:null,pending:[],batch:null,channel:null,invites:null,
    active:false,applying:false,syncing:false,online:false,projects:[],friends:[],people:[],locks:[],undo:[],redo:[],
    timer:0,poll:0,status:"",script:null,lease:0,playing:null,epoch:0,recovery:null,cameras:new Map(),cameraTimer:0};
  let pointerDown=false, opening=false, scriptRequest=0, leaving=null;
  const active=()=>s.active, owner=()=>active()&&s.team.owner_id===s.user?.id;
  const key=()=>"triancle_team:"+s.user.id+":"+s.team.id;
  function status(text){s.status=text;render()}
  function errorText(error){
    const text=String(error?.message||error);
    if(/PGRST|42883|could not find|does not exist|schema cache/i.test(text))return "Team Create needs supabase_team_create.sql installed.";
    if(/team_access_denied/.test(text))return "Your team access was removed. Your local recovery copy is kept.";
    if(/invite_not_found/.test(text))return "This invite is no longer valid.";
    return "Connection lost · changes kept on this device. Retrying…";
  }
  async function rpc(name,args={}){if(!s.sb)throw Error("not_logged_in");const r=await s.sb.rpc(name,args);if(r.error)throw r.error;return r.data}
  function persist(){
    if(!active()||!s.server)return;
    try{localStorage.setItem(key(),JSON.stringify({server:s.server,pending:s.pending,batch:s.batch,visible:s.visible}))}
    catch(_){status("Device storage is full · keep Studio open until changes are synced.")}
  }
  function cacheOwner(){
    if(!owner()||!s.server)return;
    const list=studioLoadAll(),old=list.find(g=>g.id===s.team.studio_id),payload=M.decode(s.server);
    const saved={...old,id:s.team.studio_id,created_by:s.team.owner_id,name:payload.name,map:payload.map,
      cloudDirty:false,cloudName:payload.name,updated:Date.now(),teamId:s.team.id,...(s.team.published?{publish:{...old?.publish,id:s.team.game_id}}:{})};
    if(old)list[list.indexOf(old)]=saved;else list.push(saved);studioWriteAll(list);
  }
  function capture(record=true){
    if(!active()||s.applying||!StudioEditor.isOpen()||StudioEditor.game.teamId!==s.team.id||!s.visible)return [];
    const current=M.encode(StudioEditor.game),ops=M.diff(s.visible,current);if(!ops.length)return [];
    s.pending.push(...ops);s.visible=M.clone(current);
    if(record){const now=Date.now(),last=s.undo.at(-1);if(last&&now-last.time<500){last.ops.push(...ops);last.time=now}else{s.undo.push({ops,time:now});if(s.undo.length>80)s.undo.shift()}s.redo=[]}
    persist();return ops;
  }
  function noteChange(){if(!active()||s.applying)return;capture();clearTimeout(s.timer);s.timer=setTimeout(sync,180)}
  const busy=()=>pointerDown||document.activeElement?.matches('input,textarea,[contenteditable="true"],.CodeMirror *')||StudioEditor.teamBusy?.();
  const composed=()=>M.apply(M.apply(s.server,s.batch?.ops||[]),s.pending);
  function paintRemote(force=false){
    if(!active()||!s.server||!StudioEditor.isOpen()||StudioEditor.game.teamId!==s.team.id||(!force&&busy()))return;
    capture();const next=composed();if(M.equal(next,s.visible))return;
    s.applying=true;try{StudioEditor.applyRemoteGame(M.decode(next));s.visible=M.encode(StudioEditor.game)}finally{s.applying=false}persist();
  }
  function wake(){try{s.channel?.send({type:"broadcast",event:"changed",payload:{revision:s.team.revision}})}catch(_){}}
  async function sync(){
    if(!active()||s.syncing)return;capture();s.syncing=true;const epoch=s.epoch;
    if(!s.batch&&s.pending.length)s.batch={id:crypto.randomUUID(),ops:s.pending.splice(0,2000)};
    const batch=s.batch;persist();
    try{
      const data=await rpc("studio_team_sync",{p_team:s.team.id,p_batch:batch?.id||null,p_ops:(batch?.ops||[]).map(op=>({...op,client_id:CLIENT}))});if(epoch!==s.epoch)return;
      capture();if(batch)s.batch=null;
      if(data.rejected?.length){
        s.recovery={...M.decode(s.visible),at:new Date().toISOString(),conflicts:data.rejected};
        try{localStorage.setItem(key()+":recovery",JSON.stringify(s.recovery))}catch(_){}
      }
      const changed=data.revision!==s.team.revision,previousTest=s.team.play?.id;
      s.team={...s.team,...data};s.server=data.document;s.locks=data.locks||[];s.online=true;
      if(changed)cacheOwner();
      s.status=data.rejected?.length?"Some edits conflicted · the saved team version is shown.":"";
      if(previousTest&&data.play?.id!==previousTest&&s.playing===previousTest){StudioEditor.stopPlay();s.playing=null}
      paintRemote();persist();render();if(changed&&batch)wake();
    }catch(error){if(epoch===s.epoch){s.online=false;status(errorText(error));persist()}}
    finally{if(epoch===s.epoch){s.syncing=false;if(s.pending.length&&s.online){clearTimeout(s.timer);s.timer=setTimeout(sync,100)}}}
  }
  async function flush(){
    capture();for(let i=0;i<80&&active();i++){
      if(s.syncing){await new Promise(r=>setTimeout(r,30));continue}await sync();
      if(!s.online)throw Error("Team changes are not synced yet.");if(!s.pending.length&&!s.batch)return;
    }throw Error("Team changes are still syncing.");
  }
  function history(redo=false){
    capture();const source=redo?s.redo:s.undo,target=redo?s.undo:s.redo,entry=source.pop();if(!entry)return;
    const before=M.clone(s.visible),next=M.apply(before,M.inverse(entry.ops),true),actual=M.diff(before,next);
    if(!actual.length){status("That property was changed by a teammate.");return}
    s.pending.push(...actual.map(op=>({...op,conditional:true})));target.push({ops:actual,time:0});
    s.applying=true;try{StudioEditor.applyRemoteGame(M.decode(next));s.visible=M.encode(StudioEditor.game)}finally{s.applying=false}
    persist();clearTimeout(s.timer);s.timer=setTimeout(sync,0);
  }
  function readPresence(){
    if(!s.channel)return;s.people=Object.values(s.channel.presenceState()||{}).flat().filter(p=>p.user_id);
    const clients=new Set(s.people.map(p=>p.client));for(const client of s.cameras.keys())if(!clients.has(client))s.cameras.delete(client);
    showCameras();render();
  }
  function showCameras(){StudioTeamMarkers.update([...s.cameras.values()].filter(p=>p.editing&&p.client!==CLIENT&&s.team?.members.some(m=>m.id===p.id)))}
  function cameraPresence(payload){if(!payload||payload.client===CLIENT)return;s.cameras.set(payload.client,payload);showCameras()}
  function sendCamera(){
    if(!active()||!s.channel)return;const view=StudioEditor.teamCamera();
    s.channel.send({type:"broadcast",event:"camera",payload:{...view,editing:!!view,id:s.user.id,client:CLIENT,name:s.name}});
  }
  function connect(){
    const epoch=s.epoch,ch=s.sb.channel("studio-team-v2-"+s.team.id,{config:{presence:{key:CLIENT},broadcast:{self:false}}});s.channel=ch;
    ch.on("presence",{event:"sync"},readPresence).on("broadcast",{event:"changed"},()=>sync()).on("broadcast",{event:"camera"},({payload})=>cameraPresence(payload));
    ch.subscribe(code=>{if(epoch!==s.epoch)return;if(code==="SUBSCRIBED"){ch.track({user_id:s.user.id,name:s.name,client:CLIENT});sync()}});
    clearInterval(s.poll);s.poll=setInterval(()=>{paintRemote();sync()},2500);
    clearInterval(s.cameraTimer);s.cameraTimer=setInterval(sendCamera,250);
  }
  function replaceUrl(url){try{window.history.replaceState(null,"",url)}catch(_){}}
  async function attach(data){
    if(leaving)await leaving;
    if(active())await leaveSession();
    if(StudioEditor.isOpen())StudioEditor.close(false);
    s.epoch++;s.team=data;s.server=M.clone(data.document);s.locks=data.locks||[];s.active=true;
    s.undo=[];s.redo=[];s.pending=[];s.batch=null;s.online=true;s.status="";s.recovery=null;
    let recovered;try{recovered=JSON.parse(localStorage.getItem(key())||"null")}catch(_){}
    if(recovered){s.pending=recovered.pending||[];s.batch=recovered.batch||null}
    try{s.recovery=JSON.parse(localStorage.getItem(key()+":recovery")||"null")}catch(_){}
    s.applying=true;opening=true;
    try{
      const payload=M.decode(composed());
      StudioEditor.open({id:data.studio_id,created_by:data.owner_id,teamId:data.id,name:payload.name,map:payload.map,...(data.published?{publish:{id:data.game_id}}:{})});
      s.visible=M.encode(StudioEditor.game);
    }finally{s.applying=false;opening=false}
    const url=new URL(location.href);url.searchParams.delete("team");url.searchParams.set("teamProject",data.id);replaceUrl(url);
    cacheOwner();connect();persist();render();
  }
  async function startSession(){
    if(active()||!StudioEditor.isOpen())return;const g=StudioEditor.game;
    try{
      await refreshProjects();const existing=s.projects.find(p=>p.game_id===(g.publish?.id||studioProjectId(g.id)));
      if(existing){await joinSession(existing.id);return}
      status("Saving team project…");StudioEditor.save(true);
      if(!await studioEnqueue(g))throw Error("Couldn't save private draft");
      const data=await rpc("studio_team_start",{p_game:g.publish?.id||studioProjectId(g.id),p_document:M.encode(g)});
      await attach(data);openPanel();await refreshProjects();
    }catch(error){status(errorText(error))}
  }
  async function joinSession(id,token=false){
    try{const data=await rpc(token?"studio_team_join":"studio_team_snapshot",token?{p_token:id}:{p_team:id});if(StudioEditor.isOpen()&&!active()&&StudioEditor.game.id!==data.studio_id&&StudioEditor.isDirty())StudioEditor.save(true);await attach(data);openPanel();await refreshProjects()}
    catch(error){status(errorText(error));openPanel()}
  }
  async function onEditorOpen(g){
    if(leaving)await leaving;
    if(opening||active()||!s.user)return;await refreshProjects();
    const project=s.projects.find(p=>p.game_id===(g.publish?.id||studioProjectId(g.id)));
    if(project&&StudioEditor.game===g&&!active())await joinSession(project.id);
  }
  async function leaveSession(){
    if(!active())return;capture();try{await flush()}catch(_){}persist();await releaseScript();const ch=s.channel;
    s.epoch++;s.active=false;s.team=null;s.channel=null;s.server=null;s.visible=null;s.pending=[];s.batch=null;s.syncing=false;s.people=[];s.playing=null;
    clearInterval(s.poll);clearTimeout(s.timer);if(ch){try{await s.sb.removeChannel(ch)}catch(_){}}
    clearInterval(s.cameraTimer);s.cameras.clear();StudioTeamMarkers.clear();
    const url=new URL(location.href);url.searchParams.delete("team");url.searchParams.delete("teamProject");replaceUrl(url);render();
  }
  function onEditorClose(){if(active()&&!leaving)leaving=leaveSession().finally(()=>{leaving=null})}
  async function acquireScript(id){
    if(!active())return true;
    if(s.script===id)return true;
    const request=++scriptRequest,epoch=s.epoch;
    try{
      await releaseScript(false);
      await flush();const ok=await rpc("studio_team_lock",{p_team:s.team.id,p_node:id,p_client:CLIENT});
      if(request!==scriptRequest||epoch!==s.epoch){if(ok&&active())await rpc("studio_team_lock",{p_team:s.team.id,p_node:id,p_client:CLIENT,p_release:true});return false}
      if(!ok){status("This script is being edited by a teammate.");openPanel();return false}
      s.script=id;
      s.lease=setInterval(async()=>{try{if(!await rpc("studio_team_lock",{p_team:s.team.id,p_node:id,p_client:CLIENT}))throw Error("lease_lost")}
        catch(_){StudioEditor.closeTeamScript?.();status("Script connection lost · reconnect before editing.")}},10000);return true;
    }catch(error){status(errorText(error));return false}
  }
  async function releaseScript(cancel=true){
    if(cancel)scriptRequest++;
    clearInterval(s.lease);const id=s.script;s.script=null;
    if(id&&active()){try{await flush();await rpc("studio_team_lock",{p_team:s.team.id,p_node:id,p_client:CLIENT,p_release:true})}catch(_){}}
  }
  async function teamTest(stop=false){
    if(!active())return;
    try{
      await flush();const data=await rpc("studio_team_play",{p_team:s.team.id,p_stop:stop});s.team={...s.team,...data};wake();render();
      if(stop){StudioEditor.stopPlay();s.playing=null;return}
      if(StudioPlay.isPlaying())StudioEditor.stopPlay();s.playing=data.play.id;StudioEditor.startPlay(false,{...data.play,gameId:data.game_id,teamId:data.id});
    }catch(error){status(errorText(error))}
  }
  async function refreshProjects(){if(!s.sb)return;try{s.projects=await rpc("studio_team_list")||[];window.dispatchEvent(new CustomEvent("studio-team-projects",{detail:s.projects}));render()}catch(_){}}
  async function loadFriends(){
    if(!s.user||!s.sb)return;
    try{
      const me=s.user.id,r=await s.sb.from("friendships").select("requester,addressee,status").or("requester.eq."+me+",addressee.eq."+me);
      const ids=[...new Set((r.data||[]).filter(f=>f.status==="accepted").map(f=>f.requester===me?f.addressee:f.requester))];
      const p=ids.length?await s.sb.from("player_profiles").select("id,username").in("id",ids):{data:[]};s.friends=p.data||[];render();
    }catch(_){}
  }
  async function invite(user,remove=false){
    if(!owner())return;
    try{
      const data=await rpc("studio_team_invite",{p_team:s.team.id,p_user:user,p_remove:remove});s.team={...s.team,...data};wake();render();
      if(!remove){const ch=s.sb.channel("studio-user-"+user);ch.subscribe(code=>{if(code==="SUBSCRIBED"){ch.send({type:"broadcast",event:"invite",payload:{id:data.id,game:data.document.name,from:s.name}});setTimeout(()=>s.sb.removeChannel(ch),1500)}})}
    }catch(error){status(errorText(error))}
  }
  function openPanel(){$("stTeamPanel").hidden=false;render()}
  function closePanel(){$("stTeamPanel").hidden=true;render()}
  function togglePanel(){if($("stTeamPanel").hidden){openPanel();refreshProjects();loadFriends()}else closePanel()}
  function render(){
    const panel=$("stTeamBody"),b=$("stTeam"),isOwner=owner();if(!panel)return;
    b.classList.toggle("on",active());b.setAttribute("aria-expanded",String(!$("stTeamPanel").hidden));
    b.querySelector("span").textContent=active()?"Team "+Math.max(1,new Set(s.people.map(p=>p.user_id)).size):"Team";$("stTeamDot").hidden=!active();
    $("stTeamSub").textContent=s.status||(active()?(s.pending.length||s.batch?"Saving changes…":s.online?"All changes saved":"Reconnecting…"):"Team Create");
    const button=(act,text,extra="",cls="")=>'<button type="button" class="rsBtn '+cls+'" data-team="'+act+'" '+extra+'>'+text+'</button>';
    if(!active()){
      panel.innerHTML=button("start","Enable Team Create",StudioEditor.isOpen()?"":"disabled","rsBtnPrimary stTeamStart")+'<div class="stTeamSection">Shared games</div>'+
        (s.projects.map(p=>'<div class="stTeamFriend"><b>'+esc(p.name)+'</b>'+button("join","Open",'data-id="'+esc(p.id)+'"')+'</div>').join("")||'<div class="stTeamEmpty">No shared games.</div>');return;
    }
    const play=s.team.play;
    panel.innerHTML='<div class="stTeamSection">'+esc(s.visible?.name||"Team game")+'</div><div class="stTeamActions">'+button("test",play?"Join team test":"Start team test","","rsBtnPrimary")+
      (play&&(isOwner||play.started_by===s.user.id)?button("stop-test","End test"):"")+'</div><div class="stTeamSection">Collaborators</div>'+(s.team.members||[]).map(p=>{
        const on=s.people.some(x=>x.user_id===p.id),lock=s.locks.find(l=>l.user_id===p.id);
        return '<div class="stTeamFriend"><div><b>'+esc(p.name)+'</b><small class="stTeamMemberState">'+(p.owner?'Owner · ':'')+(on?'Online':'Offline')+(lock?' · Editing script':'')+'</small></div><div>'+button("copy-user","ID",'data-id="'+esc(p.id)+'" title="Copy user ID"')+(isOwner&&!p.owner?button("remove","Remove",'data-id="'+esc(p.id)+'"'):"")+'</div></div>';
      }).join("")+(isOwner?'<div class="stTeamActions">'+button("copy","Copy invite link")+'</div><div class="stTeamSection">Invite friends</div>'+s.friends.filter(f=>!s.team.members.some(m=>m.id===f.id)).map(f=>'<div class="stTeamFriend"><span>'+esc(f.username)+'</span>'+button("invite","Invite",'data-id="'+esc(f.id)+'"')+'</div>').join(""):"")+'<div class="stTeamActions">'+(s.recovery?button("recovery","Download recovery copy"):"")+button("leave","Leave session")+'</div>';
  }
  async function onSignedIn(user,name){
    if(!user)return;if(s.user&&s.user.id!==user.id)await onSignedOut();s.user=user;s.name=name||"Player";s.sb=StudioAuth.client();if(!s.sb)return;
    if(!s.invites){const ch=s.sb.channel("studio-user-"+user.id);s.invites=ch;ch.on("broadcast",{event:"invite"},({payload})=>{
      if(!payload?.id)return;refreshProjects();const toast=$("stTeamToast");toast.hidden=false;
      toast.innerHTML='<b>'+esc(payload.from)+'</b> invited you to '+esc(payload.game)+'<div class="stTeamToastBtns"><button class="rsBtn rsBtnPrimary" data-team-project="'+esc(payload.id)+'">Open game</button><button class="rsBtn" data-team-dismiss>Dismiss</button></div>';
    });ch.subscribe()}
    await refreshProjects();loadFriends();const params=new URLSearchParams(location.search);
    if(params.get("team"))await joinSession(params.get("team"),true);else if(params.get("teamProject"))await joinSession(params.get("teamProject"));
  }
  async function onSignedOut(){await leaveSession();if(s.invites)s.sb?.removeChannel(s.invites);s.invites=null;s.user=null;s.sb=null;s.projects=[];window.dispatchEvent(new CustomEvent("studio-team-projects",{detail:[]}));closePanel()}
  $("stTeam")?.addEventListener("click",togglePanel);$("stTeamClose")?.addEventListener("click",closePanel);
  $("stTeamBody")?.addEventListener("click",async e=>{
    const b=e.target.closest("[data-team]");if(!b)return;
    switch(b.dataset.team){
      case "start":await startSession();break;case "join":await joinSession(b.dataset.id);break;
      case "leave":await leaveSession();StudioEditor.close(false);closePanel();break;
      case "test":await teamTest();break;case "stop-test":await teamTest(true);break;
      case "copy":try{const url=new URL("studio.html",location.href);url.searchParams.set("team",s.team.invite_token);await navigator.clipboard.writeText(url.href);status("Invite link copied.")}catch(_){status("Couldn't copy the invite link.")}break;
      case "invite":await invite(b.dataset.id);break;case "remove":await invite(b.dataset.id,true);break;
      case "copy-user":await navigator.clipboard.writeText(b.dataset.id);break;
      case "recovery":{const url=URL.createObjectURL(new Blob([JSON.stringify(s.recovery,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="team-recovery.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);break;}
    }
  });
  $("stTeamToast")?.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;$("stTeamToast").hidden=true;if(b.dataset.teamProject)joinSession(b.dataset.teamProject)});
  document.addEventListener("pointerdown",e=>{pointerDown=true;if(!$("stTeamPanel").hidden&&!e.target.closest('#stTeamPanel,#stTeam'))closePanel()},true);
  window.addEventListener("pointerup",()=>{pointerDown=false;setTimeout(paintRemote,0)},true);
  window.addEventListener("pointercancel",()=>{pointerDown=false},true);
  document.addEventListener("focusout",()=>setTimeout(paintRemote,0));window.addEventListener("online",()=>sync());
  window.addEventListener("beforeunload",()=>{capture();persist()});
  return {onSignedIn,onSignedOut,onEditorOpen,onEditorClose,noteChange,isActive:active,isGuest:()=>active()&&!owner(),shouldBlockSave:active,isApplying:()=>s.applying,
    startSession,joinSession,leaveSession,togglePanel,flush,refreshProjects,finishEdit:()=>{if(active()){capture();const last=s.undo.at(-1);if(last)last.time=0;}},undo:()=>history(),redo:()=>history(true),canUndo:()=>!!s.undo.length,canRedo:()=>!!s.redo.length,
    acquireScript,releaseScript,teamTest,gameId:()=>active()?s.team.game_id:"",canPublish:()=>!active()||owner(),
    info:()=>({active:active(),online:s.online,id:s.team?.id,revision:s.team?.revision,pending:s.pending.length+(s.batch?.ops.length||0),status:s.status,cameras:s.cameras.size,members:s.team?.members.length})};
})();
window.StudioTeam=StudioTeam;

/* Two real Studios and real game iframes, separate accounts, real PostgreSQL RPCs.
   Only Realtime transport is relayed in-process so the test needs no live project. */
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const http=require('node:http'),{spawn,execFileSync}=require('node:child_process');
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'playwright'):'playwright');
const {fixture}=require('./team-fixture.cjs');
let baseURL;
const testClient=`(()=>{
 const channels=new Map();window.__rtReceive=(id,type,event,payload)=>{const ch=channels.get(id);if(!ch)return;if(type==='presence')ch.ps=payload;for(const h of ch.handlers)if(h.type===type&&(type==='presence'||h.event===event))h.fn(type==='broadcast'?{payload}:{});};
 const channel=(name,options={})=>{
  const id=crypto.randomUUID(),ch={name,id,handlers:[],ps:{},
   on(type,filter,fn){this.handlers.push({type,event:filter.event,fn});return this},
   subscribe(fn){window.teamRT({action:'join',id,name,options}).then(()=>fn?.('SUBSCRIBED'));return this},
   track(meta){return window.teamRT({action:'track',id,meta})},untrack(){return window.teamRT({action:'untrack',id})},
   presenceState(){return this.ps},send(msg){return window.teamRT({action:'send',id,msg})}
  };channels.set(id,ch);return ch;
 };
 const client={auth:{async getSession(){return {data:{session:{user:window.testUser,access_token:window.testUser.id}}}},async getUser(){return {data:{user:window.testUser}}},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}},
  channel,removeChannel(ch){channels.delete(ch.id);return window.teamRT({action:'leave',id:ch.id})},
  async rpc(name,args){return window.teamDB({type:'rpc',name,args})},
  from(table){const r={type:'table',table,action:'select',filters:[]};let q;
   const send=()=>window.teamDB(r);q={select(cols){r.cols=cols;return q},eq(k,v){r.filters.push([k,v]);return q},in(k,v){r.in=[k,v];return q},or(){return q},order(){return q},limit(){return q},
    update(data){r.action='update';r.data=data;return q},insert(data){r.action='insert';r.data=data;return q},delete(){r.action='delete';return q},upsert(data){r.action='upsert';r.data=data;return q},
    single(){r.single=true;return send()},maybeSingle(){r.single=true;return send()},then(a,b){return send().then(a,b)}};return q;
  }};
 window.testClient=client;window.supabase={createClient:()=>client};
})();`;
(async()=>{
 const {db,as,rpc,users:[owner,builder,stranger]}=await fixture(),browser=await chromium.launch({channel:'msedge',headless:true});
 let admissionGate=null;
 const authServer=http.createServer(async(req,res)=>{
  const user=String(req.headers.authorization||'').replace('Bearer ','');let input='';for await(const chunk of req)input+=chunk;
  try{
   let data;
   if(req.url==='/auth/v1/user'){if(admissionGate)await admissionGate;if(![owner,builder,stranger].includes(user))throw Error('unauthorized');data={id:user,user_metadata:{username:user===owner?'Owner':'Builder'}};}
   else if(req.url==='/rest/v1/rpc/game_runtime_load'){
    if(req.headers.apikey!=='sb_secret_fixture_only'||req.headers.authorization)throw Error('Secret API key must be passed as apikey, not as a bearer JWT');data=(await db.query('select game_runtime_load($1) result',[JSON.parse(input).p_game])).rows[0].result;
   }
   else if(req.url.startsWith('/rest/v1/badges'))data=(await as(user,"select badge from badges where user_id=$1 and badge='alpha'",[user])).rows;
   else if(req.url.startsWith('/rest/v1/rpc/'))data=await rpc(user,req.url.split('/').at(-1),JSON.parse(input||'{}'));
   else if(req.url.startsWith('/rest/v1/gamepass_inventory'))data=(await as(user,'select pass_id from gamepass_inventory where user_id=$1',[user])).rows;
   else if(req.url.startsWith('/rest/v1/gamepasses')){const url=new URL(req.url,'http://test'),game=url.searchParams.get('game_id').replace('eq.','');data=(await as(user,'select id from gamepasses where game_id=$1',[game])).rows;}
   else throw Error('not found');
   res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));
  }catch(e){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({message:e.message}))}
 });
 await new Promise(r=>authServer.listen(0,'127.0.0.1',r));
 const portProbe=http.createServer();await new Promise(r=>portProbe.listen(0,'127.0.0.1',r));const port=portProbe.address().port;await new Promise(r=>portProbe.close(r));
 const root=path.resolve(__dirname,'..');
 const testTarget=path.join(root,'rust/triancle-server/target/team-tests');
 execFileSync('cargo',['build','--manifest-path',path.join(root,'rust/triancle-server/Cargo.toml'),'--target-dir',testTarget],{cwd:root,stdio:'pipe'});
 const server=spawn(path.join(testTarget,'debug/triancle-server'+(process.platform==='win32'?'.exe':'')),[],{cwd:root,env:{...process.env,PORT:String(port),HOST:'127.0.0.1',SUPABASE_URL:'http://127.0.0.1:'+authServer.address().port,SUPABASE_ANON_KEY:'test',SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture_only',TRIANCLE_ROOT:root},windowsHide:true,stdio:'pipe'});
 baseURL='http://127.0.0.1:'+port;
 for(let i=0;i<60;i++){try{if((await fetch(baseURL+'/healthz')).ok)break}catch(_){}await new Promise(r=>setTimeout(r,100))}
 const runtimeLogs=[],errors=[],offline=new Set(),lostAck=new Set(),channels=new Map();
 const deliver=async(ch,type,event,data)=>{try{await ch.frame.evaluate(({id,type,event,data})=>window.__rtReceive?.(id,type,event,data),{id:ch.id,type,event,data})}catch(_){channels.delete(ch.id)}};
 const presence=async name=>{const peers=[...channels.values()].filter(c=>c.name===name),ps={};for(const p of peers)if(p.meta)ps[p.options.config?.presence?.key||p.id]=[p.meta];await Promise.all(peers.map(p=>deliver(p,'presence','sync',ps)))};
 async function query(user,r){
  if(offline.has(user))return {error:{message:'network disconnected'}};
  try{
   if(r.type==='rpc'){
    const data=await rpc(user,r.name,r.args);
    if(r.name==='studio_team_sync'&&r.args.p_batch&&lostAck.delete(user))return {error:{message:'lost acknowledgement'}};
    return {data};
   }
   const table=r.table;
   if(table==='player_profiles')return {data:r.single?{id:user,username:user===owner?'Owner':'Builder'}:[{id:user,username:user===owner?'Owner':'Builder'}]};
   if(!['studio_games','custom_games','gamepasses','gamepass_inventory'].includes(table))return {data:r.single?null:[]};
   const args=[],bind=v=>{args.push(v);return '$'+args.length},where=r.filters.map(([k,v])=>`"${k}"=${bind(v)}`);
   if(r.in)where.push(`"${r.in[0]}"=any(${bind(r.in[1])})`);
   let sql;
   if(r.action==='select')sql=`select * from ${table}`;
   else if(r.action==='insert'||r.action==='upsert'){const keys=Object.keys(r.data);sql=`insert into ${table}(${keys.map(k=>`"${k}"`).join(',')}) values(${keys.map(k=>bind(r.data[k])).join(',')})`;}
   else if(r.action==='update'){sql=`update ${table} set ${Object.entries(r.data).map(([k,v])=>`"${k}"=${bind(v)}`).join(',')}`;}
   else sql=`delete from ${table}`;
   if(where.length)sql+=' where '+where.join(' and ');
   if(r.action!=='select')sql+=' returning *';
   const result=await as(user,sql,args);return {data:r.single?result.rows[0]||null:result.rows};
  }catch(e){return {error:{message:e.message}}}
 }
 async function actor(user,delayed=false){
  const context=await browser.newContext({viewport:{width:1500,height:1000}});
  if(delayed){
   await context.routeWebSocket(baseURL.replace('http','ws')+'/',ws=>{
    const server=ws.connectToServer();
    // Preserve WebSocket ordering while varying each direction's delay.
    const relay=target=>{let due=0,count=0,chain=Promise.resolve();return message=>{due=Math.max(due,Date.now()+80+(++count%5)*20);const delivery=due;chain=chain.then(()=>new Promise(resolve=>setTimeout(resolve,Math.max(0,delivery-Date.now())))).then(()=>{try{target.send(message)}catch(_){}})}};
    const toServer=relay(server);let dropped=false;
    ws.onMessage(message=>{const p=JSON.parse(String(message));if(!dropped&&p.t==='s'&&p.inputs?.length){dropped=true;return}toServer(message)});server.onMessage(relay(ws));
   });
  }
  await context.addInitScript(({user})=>{window.testUser={id:user,user_metadata:{username:user.startsWith('1')?'Owner':'Builder'}}},{user});
  await context.route(/cdn\.jsdelivr\.net\/npm\/@supabase\//,r=>r.fulfill({contentType:'text/javascript',body:testClient}));
  await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());
  // Keep the isolated fixture on its own simulation, including game iframes.
  await context.route('**/js/core/config.js*',async r=>{
   const response=await r.fetch(),source=await response.text();
   await r.fulfill({response,body:source.replace(/TEAM_SERVER_URL:\s*"[^"]*"/,'TEAM_SERVER_URL: '+JSON.stringify(baseURL.replace('http','ws')))});
  });
  await context.exposeBinding('teamDB',(_source,r)=>query(user,r));
  await context.exposeBinding('teamRT',async({frame},r)=>{
   if(r.action==='join'){channels.set(r.id,{...r,frame});return}
   const ch=channels.get(r.id);if(!ch)return;
   if(r.action==='track'){ch.meta=r.meta;await presence(ch.name)}
   if(r.action==='untrack'){delete ch.meta;await presence(ch.name)}
   if(r.action==='leave'){channels.delete(r.id);await presence(ch.name)}
   if(r.action==='send'){const msg=r.msg;await Promise.all([...channels.values()].filter(p=>p.name===ch.name&&p.id!==ch.id).map(p=>deliver(p,'broadcast',msg.event,msg.payload)));return 'ok'}
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/Triancle server|Server script|Gravity|Luau|script error/i.test(m.text()))runtimeLogs.push(m.text())});
  await page.goto(baseURL+'/studio.html',{waitUntil:'networkidle'});await install(page);return {page,context};
 }
 async function install(page){await page.waitForFunction(()=>typeof StudioTeam!=='undefined');await page.evaluate(async()=>{
  StudioAuth.client=()=>testClient;StudioAuth.user=()=>testUser;StudioAuth.name=()=>testUser.user_metadata.username;
  studioUseAccount(testUser,testClient);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};
  await StudioTeam.onSignedIn(testUser,testUser.user_metadata.username);
 })}
 const wait=async(page,fn,arg)=>page.waitForFunction(fn,arg,{timeout:15000});
 try{
  const a=await actor(owner),b=await actor(builder);
  if(process.env.TRIANCLE_MOVEMENT_ONLY){
   const delayed=await actor(owner,true);await require('./playtest-movement.cjs')(delayed.page);await delayed.context.close();
   assert.deepEqual(errors,[]);return;
  }
  if(process.env.TRIANCLE_PRESENTATION_ONLY){
   await require('./playtest-presentation.cjs')(a.page,()=>{let unlock;admissionGate=new Promise(resolve=>{unlock=resolve});return()=>{admissionGate=null;unlock()}});
   assert.deepEqual(errors,[]);return;
  }
  await a.page.evaluate(()=>{
   const apply=SceneLighting.apply;SceneLighting.apply=(...args)=>{const result=apply(...args);window.lightingPreview={sun:args[3].intensity,exposure:args[1].toneMappingExposure,shadows:args[3].castShadow,fog:args[0].fog.far};return result;};
  });
  await a.page.evaluate(({gravityServer,gravityClient})=>{
   const g=studioNewGame('Team workshop');StudioEditor.open(g);
   StudioEditor.pluginAddScript('Script','ServiceLogic','ServerScriptService',`local service=game:GetService("ServerScriptService")
assert(service:FindFirstChild("ServiceLogic"),"Server scripts must find their service")
local lighting=game:GetService("Lighting")
assert(lighting.ClassName=="Lighting","Lighting must be a service")
game.setVar("ServiceReady","yes")
game.onServerEvent("LightingProbe",function() lighting.ClockTime=19;lighting.FogStart=25;game.setVar("LightingChanged","yes") end)`);
   const privateFolder=StudioEditor.pluginAddFolder('PrivateServerFolder','ServerScriptService');
   StudioEditor.pluginAddScript('LocalScript','PrivateClient',privateFolder,'error("PRIVATE_SERVICE_SOURCE_SENTINEL")');
   StudioEditor.pluginAddScript('Script','ServiceBlocks','ServerScriptService','');const serviceBlocks=InstanceTree.nodes(g.map).find(n=>n.name==='ServiceBlocks');serviceBlocks.mode='blocks';serviceBlocks.blocks=[{type:'onStart',args:{}},{type:'setLighting',args:{lightingProp:'ShadowSoftness',value:'.8'}}];
   const props=StudioEditor.pluginAddObject('Folder','Grabbable','workspace');
   StudioEditor.pluginAddPart('GravityCrate','Block',4,7,2,3,3,3);
   StudioEditor.pluginSetPartParent('GravityCrate',props);StudioEditor.pluginSetPart('GravityCrate','Anchored',false);
   StudioEditor.pluginAddScript('Script','GravityServer','workspace',gravityServer);
   StudioEditor.pluginAddScript('LocalScript','GravityClient','workspace',gravityClient);
   StudioEditor.pluginAddPart('Shared','Block');StudioEditor.pluginAddPart('Other','Block');
   StudioEditor.pluginAddPart('Drop','Block',20,35,0,4,2,4);StudioEditor.pluginSetPart('Drop','Anchored',false);
   const hud=StudioEditor.pluginAddGui('ScreenGui','HUD'),frame=StudioEditor.pluginAddGui('Frame','Panel',hud);
   StudioEditor.pluginAddGui('TextButton','Buy',frame);StudioEditor.pluginAddScript('Script','Logic','workspace','print("Ready")');
   StudioEditor.pluginAddGui('Frame','AdminPanel',hud);StudioEditor.pluginSetGui('AdminPanel','Visible',false);StudioEditor.pluginSetGui('AdminPanel','Position','0,400,0,50');
   StudioEditor.pluginAddGui('TextButton','AdminAction','AdminPanel');
   StudioEditor.pluginAddScript('Script','Once','workspace','');const once=StudioEditor.game.map.workspaceScripts.find(n=>n.name==='Once');once.mode='blocks';once.blocks=[{type:'onStart',args:{}},{type:'changeVar',args:{var:'Starts',n:'1'}}];
   StudioEditor.pluginAddScript('LocalScript','Identity','workspace','game.setVar("MyId", game.userId())');
   StudioEditor.pluginAddScript('Script','Rigs','workspace',`game.setPrivateVar("Secret", "SERVER_PRIVATE_SENTINEL")
game.onCharacterAdded(function(character, user)
  local shoulder=character:FindFirstChild("Right Shoulder",true)
  assert(shoulder.Part0==character.Torso,"Joint part references must be stable")
  shoulder.Transform=CFrame.Angles(0,0,math.rad(35))
  character.Head.Color="#40ccaa"
  character.Humanoid.WalkSpeed=18
  local hat=game.createCharacterPart("ServerHat",Vector3.new(.6,.4,.6),CFrame.new(0,5.5,0),user)
  game.createJoint("WeldConstraint","HatWeld",character.Head,hat,user)
  game.setVar("RigReady", "yes")
end)
game.onServerEvent("SecureAction",function(data,user)
  if data.action=="wave" then
    game.jointTransform("RightShoulder",0,0,0,0,0,60,user)
    game.setVar("VerifiedActor",user)
    game.fireClient(user,"Acknowledged",{who=user,number=7,text="hello|world"})
  end
end)`);
   StudioEditor.pluginAddScript('LocalScript','ClientEvents','workspace',`game.onClientEvent("Acknowledged",function(data) game.setVar("LocalAck", data.who..":"..tostring(data.number)..":"..data.text) end)
game.onCharacterAdded(function(character) assert(character.Head==character.Head,"Stable client references");game.setVar("LocalCharacter",character.Head.ClassName) end)`);
   const wr=StudioEditor.pluginAddObject('Part','WeldRoot','workspace'),wa=StudioEditor.pluginAddObject('Part','WeldArm','workspace');
   for(const[name,x]of[['WeldRoot',35],['WeldArm',39]]){StudioEditor.pluginSetPart(name,'X',x);StudioEditor.pluginSetPart(name,'Y',15);StudioEditor.pluginSetPart(name,'Z',10);}StudioEditor.pluginSetPart('WeldArm','Anchored',false);
   const sceneWeld=StudioEditor.pluginAddObject('WeldConstraint','SceneWeld',wr);StudioEditor.pluginSetGui(sceneWeld,'Part0',wr);StudioEditor.pluginSetGui(sceneWeld,'Part1',wa);
   StudioEditor.pluginAddScript('Script','SceneObjects','workspace',`local a=workspace:FindFirstChild("WeldRoot")
local b=workspace:FindFirstChild("WeldArm")
local saved=workspace:FindFirstChild("SceneWeld",true)
assert(saved:IsA("WeldConstraint") and saved.Part0==a and saved.Part1==b,"Saved joint must be a real instance")
local anchor=Instance.new("Part",workspace)
anchor.Name="CreatedAnchor"
anchor.Size=Vector3.new(2,2,2)
anchor.CFrame=CFrame.new(60,12,10)
local arm=Instance.new("Part",workspace)
arm.Name="CreatedArm"
arm.Anchored=false
arm.CFrame=CFrame.new(64,12,10)
local weld=Instance.new("WeldConstraint",anchor)
weld.Name="CreatedWeld"
weld.Part0=anchor
weld.Part1=arm
assert(weld.Parent==anchor and weld.Active,"Created joint must be active")
game.setVar("SceneInstancesReady","yes")
game.onServerEvent("MoveAssembly",function(data,user)
 if data.action=="move" then a.CFrame=CFrame.new(80,15,10);anchor.CFrame=CFrame.new(70,12,10);game.setVar("AssemblyMoved","yes")end
 if data.action=="clearProp" then workspace:FindFirstChild("GravityCrate",true).CFrame=CFrame.new(30,20,-30);game.setVar("GravityCleared","yes")end
end)
game.onCharacterAdded(function(character)
 local part=Instance.new("Part",character)
 part.Name="ConstructorPart"
 part.CFrame=character.Head.CFrame*CFrame.new(0,1.5,0)
 local joint=Instance.new("WeldConstraint",character.Head)
 joint.Part0=character.Head
 joint.Part1=part
 assert(joint.Active and joint.Parent==character.Head,"Character instances must connect")
 game.setVar("CharacterInstancesReady","yes")
end)`);
   StudioEditor.pluginAddScript('Script','BlocksEditing','workspace','');const blocksEditing=StudioEditor.game.map.workspaceScripts.find(n=>n.name==='BlocksEditing');blocksEditing.mode='blocks';blocksEditing.blocks=[{id:'be-start',type:'onStart',args:{}},{id:'be-loop',type:'repeat',args:{n:'3'},body:[{id:'be-wait',type:'wait',args:{n:'1'}}]}];
  },{gravityServer:fs.readFileSync(path.join(root,'examples/gravity-gun/Server.lua'),'utf8'),gravityClient:fs.readFileSync(path.join(root,'examples/gravity-gun/Client.lua'),'utf8')});
  assert.equal(await a.page.locator('#stTree [data-service="serverScriptService"]').count(),1);
  await a.page.locator('#stTree [data-service="lighting"]').click();
  await a.page.locator('#stProps input[type="number"][data-lighting="ClockTime"]').fill('21');
  assert.equal(await a.page.evaluate(()=>lightingPreview.sun),0);
  assert.equal(await a.page.locator('#stProps input[type="range"][data-lighting="ClockTime"]').inputValue(),'21');
  await a.page.locator('#stProps input[type="number"][data-lighting="ExposureCompensation"]').fill('1');
  assert.equal(await a.page.evaluate(()=>lightingPreview.exposure),2);
  await a.page.locator('#stProps input[type="checkbox"][data-lighting="GlobalShadows"]').uncheck();
  assert.equal(await a.page.evaluate(()=>lightingPreview.shadows),false);
  await a.page.locator('#stProps input[type="number"][data-lighting="ClockTime"]').fill('14');
  assert.ok(await a.page.evaluate(()=>lightingPreview.sun)>0);
  await a.page.locator('#stTeam').click();await a.page.locator('[data-team="start"]').click();
  await wait(a.page,()=>StudioTeam.isActive());
  const team=(await db.query('select * from studio_teams')).rows[0];
  await b.page.evaluate(token=>StudioTeam.joinSession(token,true),team.invite_token);
  await wait(b.page,()=>StudioTeam.isActive());
  assert.equal(await b.page.evaluate(()=>StudioEditor.game.id),await a.page.evaluate(()=>StudioEditor.game.id));
  for(const p of [a.page,b.page]){if(await p.locator('#stTeamPanel').isVisible())await p.locator('#stTeamClose').click();await p.locator('#stTree [data-service="lighting"]').click();}
  await Promise.all([a.page.locator('#stProps input[type="number"][data-lighting="Brightness"]').fill('3'),b.page.locator('#stProps input[type="number"][data-lighting="FogEnd"]').fill('750')]);
  await Promise.all([a.page.evaluate(()=>StudioTeam.flush()),b.page.evaluate(()=>StudioTeam.flush())]);
  for(const p of [a.page,b.page])await p.locator('#stTree [data-service="lighting"]').click();
  for(const p of [a.page,b.page])await wait(p,()=>StudioEditor.game.map.lighting.Brightness===3&&StudioEditor.game.map.lighting.FogEnd===750);
  for(const p of [a.page,b.page]){try{await wait(p,()=>StudioTeamMarkers.positions().length===1)}catch(e){console.error('Marker diagnostics',await p.evaluate(()=>({info:StudioTeam.info(),camera:StudioEditor.teamCamera(),markers:StudioTeamMarkers.positions()})),errors);throw e}}
  await a.page.locator('#stCanvas').click({position:{x:400,y:220}});await a.page.keyboard.down('w');
  await wait(b.page,()=>StudioTeamMarkers.positions()[0]?.[2]<33);await a.page.keyboard.up('w');
  if(process.env.TRIANCLE_TEST_SCREENSHOTS){fs.mkdirSync(process.env.TRIANCLE_TEST_SCREENSHOTS,{recursive:true});await b.page.screenshot({path:path.join(process.env.TRIANCLE_TEST_SCREENSHOTS,'team-marker.png')})}
  const sharedPart=async(page,name)=>page.evaluate(name=>StudioEditor.game.map.parts.find(p=>p[13]===name),name);
  // Two clients edit different fields of the same stable object before either syncs.
  await Promise.all([a.page.evaluate(()=>{StudioEditor.pluginSetPart('Shared','X',22)}),b.page.evaluate(()=>{StudioEditor.pluginSetPart('Shared','Color','#ff6600')})]);
  await Promise.all([a.page.evaluate(()=>StudioTeam.flush()),b.page.evaluate(()=>StudioTeam.flush())]);
  for(const p of [a.page,b.page])await wait(p,()=>{const r=StudioEditor.game.map.parts.find(p=>p[13]==='Shared');return r[3]===22&&r[7]===0xff6600});
  // Concurrent inserts use unique IDs, and deletion doesn't shift another part's identity.
  await Promise.all([a.page.evaluate(()=>StudioEditor.pluginAddPart('A only','Block')),b.page.evaluate(()=>StudioEditor.pluginAddPart('B only','Block'))]);
  await Promise.all([a.page.evaluate(()=>StudioTeam.flush()),b.page.evaluate(()=>StudioTeam.flush())]);
  for(const p of [a.page,b.page])await wait(p,()=>StudioEditor.pluginPartNames().includes('A only')&&StudioEditor.pluginPartNames().includes('B only'));
  await Promise.all([a.page.evaluate(()=>StudioEditor.pluginDeletePart('A only')),b.page.evaluate(()=>StudioEditor.pluginSetPart('Other','Y',30))]);
  await Promise.all([a.page.evaluate(()=>StudioTeam.flush()),b.page.evaluate(()=>StudioTeam.flush())]);
  await wait(a.page,()=>StudioEditor.pluginGetPart('Other','Y')===30&&!StudioEditor.pluginPartNames().includes('A only'));
  // Per-user undo leaves the other user's work in place.
  await new Promise(r=>setTimeout(r,550));await a.page.evaluate(()=>StudioEditor.pluginSetPart('Shared','Z',44));await a.page.evaluate(()=>StudioTeam.flush());
  await b.page.evaluate(()=>StudioEditor.pluginSetPart('Other','Color','#00ff00'));await b.page.evaluate(()=>StudioTeam.flush());
  await a.page.evaluate(()=>StudioTeam.undo());await a.page.evaluate(()=>StudioTeam.flush());
  await wait(a.page,()=>StudioEditor.pluginGetPart('Other','Color')==='#00ff00'&&StudioEditor.pluginGetPart('Shared','Z')!==44);
  // A dropped acknowledgement retries the same batch, including after reload.
  lostAck.add(builder);await b.page.evaluate(()=>StudioEditor.pluginSetPart('Shared','Transparency',.45));
  await b.page.evaluate(()=>StudioTeam.flush().catch(()=>{}));
  await b.page.reload({waitUntil:'networkidle'});await install(b.page);await b.page.evaluate(()=>StudioTeam.flush());
  assert.equal((await sharedPart(b.page,'Shared'))[8],.45);
  offline.add(builder);await b.page.evaluate(()=>StudioEditor.pluginSetPart('Other','Z',66));await b.page.evaluate(()=>StudioTeam.flush().catch(()=>{}));
  await b.page.reload({waitUntil:'networkidle'});offline.delete(builder);await install(b.page);await b.page.evaluate(()=>StudioTeam.flush());
  await wait(a.page,()=>StudioEditor.pluginGetPart('Other','Z')===66);
  const pass=(await as(owner,"insert into gamepasses(game_id,name,price) values($1,'Team VIP',10) returning id",[team.game_id])).rows[0].id;
  // Open the real Code editor. A second client cannot open the same script.
  for(const p of [a.page,b.page])if(await p.locator('#stTeamPanel').isVisible())await p.locator('#stTeamClose').click();
  const script=await a.page.evaluate(()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='Logic').id);
  await a.page.locator('#stTree [data-gui="'+script+'"]').click();await a.page.locator('[data-open-script]').click();await a.page.locator('#stScriptEditor').waitFor({state:'visible'});
  await b.page.locator('#stTree [data-gui="'+script+'"]').click();await b.page.locator('[data-open-script]').click();await wait(b.page,()=>StudioTeam.info().status.includes('being edited'));
  assert.equal(await b.page.locator('#stScriptEditor').isVisible(),false);
  await b.page.evaluate(()=>StudioEditor.pluginSetScript('Logic','code','print("Unsynced script draft")'));
  await b.page.evaluate(()=>StudioTeam.flush());
  assert.ok(await b.page.evaluate(()=>JSON.parse(localStorage.getItem('triancle_team:'+testUser.id+':'+StudioTeam.info().id+':recovery')).map.workspaceScripts.some(n=>n.code?.includes('Unsynced script draft'))));
  await a.page.evaluate(({id,owner})=>document.querySelector('.CodeMirror').CodeMirror.setValue('game.onClick("Buy", function() game.promptGamepass("'+id+'") end)\ngame.onPlayerJoined(function() if game.isUser("'+owner+'") then game.guiVisible("AdminPanel", true) end end)\ngame.onClick("AdminAction", function() if game.isUser("'+owner+'") then game.changeVar("Protected", 1) end end)'),{id:pass,owner});
  await a.page.evaluate(()=>StudioTeam.flush());await a.page.locator('#stScriptClose').click();
  await wait(b.page,()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='Logic').code.includes('promptGamepass'));
  assert.equal(await b.page.evaluate(id=>StudioTeam.acquireScript(id),script),true);await b.page.evaluate(()=>StudioTeam.releaseScript());
  // An unrelated teammate edit replaces map objects while a block editor is open.
  const blockScript=await a.page.evaluate(()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='BlocksEditing').id);
  await a.page.locator('#stTree [data-gui="'+blockScript+'"]').click();await a.page.locator('[data-open-script]').click();await a.page.locator('#stScriptEditor').waitFor({state:'visible'});
  const blockInput=a.page.locator('[data-block="be-wait"] > .blkRow [data-arg="n"]');
  const blockValue=()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='BlocksEditing').blocks[1].body[0].args.n;
  await blockInput.fill('7');await a.page.locator('#stScriptStack').click({position:{x:5,y:5}});await a.page.evaluate(()=>StudioTeam.flush());await wait(b.page,()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='BlocksEditing').blocks[1].body[0].args.n==='7');
  await b.page.evaluate(()=>StudioEditor.pluginSetPart('Other','Z',87));await b.page.evaluate(()=>StudioTeam.flush());await wait(a.page,()=>StudioEditor.pluginGetPart('Other','Z')===87);
  await blockInput.fill('9');assert.equal(await a.page.evaluate(blockValue),'9');assert.equal(await a.page.evaluate(()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='BlocksEditing').blocks[1].args.n),'3');
  await a.page.locator('#stScriptStack').click({position:{x:5,y:5}});await a.page.evaluate(()=>StudioTeam.flush());await wait(b.page,()=>StudioEditor.game.map.workspaceScripts.find(n=>n.name==='BlocksEditing').blocks[1].body[0].args.n==='9');
  await a.page.keyboard.press('Control+z');assert.equal(await blockInput.inputValue(),'7');assert.equal(await a.page.evaluate(()=>StudioEditor.pluginGetPart('Other','Z')),87);
  await a.page.keyboard.press('Control+y');assert.equal(await blockInput.inputValue(),'9');await a.page.locator('#stScriptClose').click();await a.page.evaluate(()=>StudioTeam.flush());
  // Both real game iframes join one room and see each other's avatars and movement.
  await a.page.evaluate(()=>StudioTeam.teamTest());await b.page.evaluate(()=>StudioTeam.teamTest());
  for(const p of [a.page,b.page])await wait(p,()=>document.querySelector('.stPlayFrame')?.contentWindow?.location.search.includes('playtest=1'));
  const frames=[a,b].map(x=>x.page.frames().find(f=>f.url().includes('playtest=1')));assert.ok(frames.every(Boolean));
  try{for(const frame of frames)await frame.waitForFunction(()=>typeof NET!=='undefined'&&NET.status==='online'&&players.size>=2)}catch(e){console.error('Team join diagnostics',errors,runtimeLogs,await Promise.all(frames.map(f=>f.evaluate(()=>({status:typeof NET!=='undefined'?NET.status:'not booted',inGame,players:players.size})))));throw e;}
  const rooms=await Promise.all(frames.map(f=>f.evaluate(()=>({room:CFG.ROOM,id:curGame.id,peer:[...players.values()].find(p=>!p.local)?.name}))));
  assert.equal(rooms[0].room,rooms[1].room);assert.equal(rooms[1].id,team.game_id);assert.equal(rooms[0].peer,'Builder');assert.equal(rooms[1].peer,'Owner');
  const denied=await b.page.evaluate(({teamId,playId,token})=>new Promise(resolve=>{const ws=new WebSocket(location.origin.replace('http','ws'));ws.onopen=()=>ws.send(JSON.stringify({t:'teamJoin',teamId,playId,token}));ws.onmessage=e=>{const p=JSON.parse(e.data);if(p.t==='teamError'){resolve(true);ws.close()}};setTimeout(()=>{ws.close();resolve(false)},5000)}),{teamId:team.id,playId:(await rpc(owner,'studio_team_snapshot',{p_team:team.id})).play.id,token:stranger});
  assert.equal(denied,true,'a known room ID does not grant access');
  await frames[0].waitForFunction(()=>String(scriptVar(guiLayerMap,'Starts'))==='1');await frames[1].waitForFunction(()=>String(scriptVar(guiLayerMap,'Starts'))==='1');
  for(const frame of frames){
   await frame.waitForFunction(()=>scriptVar(guiLayerMap,'ServiceReady')==='yes');
   assert.equal(await frame.evaluate(()=>Object.values(WorldObjectRuntime.snapshot()).some(n=>n.Name==='ServiceLogic'||n.Name==='PrivateServerFolder')),false);
   assert.equal(await frame.evaluate(()=>WorldObjectRuntime.snapshot().lighting.Brightness),3);
   assert.equal(await frame.evaluate(()=>WorldObjectRuntime.snapshot().lighting.ShadowSoftness),.8);
  }
  for(const frame of frames){
   await frame.waitForFunction(()=>scriptVar(guiLayerMap,'RigReady')==='yes'&&scriptVar(guiLayerMap,'LocalCharacter')==='Part');
   await frame.waitForFunction(()=>localAvatar.rig.ServerHat?.visible&&Math.abs(localAvatar.rig.RightArm.quaternion.z)>.1);
   assert.equal(await frame.evaluate(()=>localAvatar.rig.Head.children[0].material.color.getHexString()),'40ccaa');
   assert.equal(await frame.evaluate(()=>CharacterRigs.snapshot(scriptingUserId()).HatWeld.ClassName),'WeldConstraint');
   assert.equal(await frame.evaluate(()=>Object.hasOwn(guiLayerMap.vars,'Secret')),false);
  }
  for(const frame of frames){
   try{await frame.waitForFunction(()=>scriptVar(guiLayerMap,'SceneInstancesReady')==='yes'&&scriptVar(guiLayerMap,'CharacterInstancesReady')==='yes')}catch(e){console.error('Scene instance diagnostics',runtimeLogs,await frame.evaluate(()=>({vars:guiLayerMap.vars,objects:WorldObjectRuntime.snapshot()})));throw e;}
   await frame.waitForFunction(()=>PART_MESHES.has('CreatedArm'));
  }
  await frames[0].evaluate(()=>TriancleTeamRuntime.remote('MoveAssembly',{action:'move'}));
  for(const frame of frames)await frame.waitForFunction(()=>Math.abs(PART_MESHES.get('WeldArm').position.x-84)<.01&&Math.abs(PART_MESHES.get('CreatedArm').position.x-74)<.01);
  await frames[0].evaluate(async()=>{await startCodeScript({name:'WorldReader',class:'LocalScript',code:'local joint=workspace:FindFirstChild("SceneWeld",true); assert(joint.Part0==workspace:FindFirstChild("WeldRoot")); game.setVar("LocalWorldRead",joint.ClassName)'},guiLayerMap)});
  await frames[0].waitForFunction(()=>scriptVar(guiLayerMap,'LocalWorldRead')==='WeldConstraint');
  await frames[0].evaluate(()=>TriancleTeamRuntime.remote('SecureAction',{action:'wave',userId:'forged'}));
  await frames[0].waitForFunction(()=>scriptVar(guiLayerMap,'VerifiedActor')===scriptingUserId());
  await frames[0].waitForFunction(()=>scriptVar(guiLayerMap,'LocalAck')===scriptingUserId()+':7:hello|world');
  assert.notEqual(await frames[1].evaluate(()=>scriptVar(guiLayerMap,'LocalAck')),owner+':7:hello|world');
  assert.equal(await frames[0].evaluate(()=>scriptingUserId()),owner);assert.equal(await frames[1].evaluate(()=>scriptingUserId()),builder);
  // The actual viewport click drives the example LocalScript and server handler.
  for(const frame of frames)await frame.evaluate(()=>{
   window.gravityReplies=[];window.addEventListener('triancle-client-event',e=>{if(e.detail.name==='GravityGunState')window.gravityReplies.push(e.detail.data)});
  });
  await frames[0].waitForFunction(()=>PART_MESHES.get('GravityCrate')?.position.y<4);
  const pick=await frames[0].evaluate(()=>{
   const mesh=PART_MESHES.get('GravityCrate'),p=mesh.position.clone().project(camera),rect=canvas.getBoundingClientRect();
   return{x:(p.x+1)*rect.width/2,y:(1-p.y)*rect.height/2};
  });
  try{
   await frames[0].locator('#c').click({position:pick});
   await frames[0].waitForFunction(()=>gravityReplies.some(r=>r.held));
  }catch(e){console.error('Gravity click diagnostics',pick,runtimeLogs,await frames[0].evaluate(()=>({replies:gravityReplies,player:player.pos?.toArray(),objects:WorldObjectRuntime.snapshot()})));throw e;}
  const box=await frames[0].locator('#c').boundingBox();await frames[0].locator('#c').hover({position:{x:pick.x,y:box.height*.1}});
  try{for(const frame of frames)await frame.waitForFunction(()=>PART_MESHES.get('GravityCrate').position.y>4.5)}catch(e){console.error('Gravity movement diagnostics',errors,runtimeLogs,await frames[0].evaluate(()=>JSON.stringify({replies:gravityReplies,ray:GamePointer.ray(),objects:Object.values(WorldObjectRuntime.snapshot()).filter(n=>n.ClassName==='Part').map(n=>({name:n.Name,cf:n.CFrame,size:n.Size}))})));throw e;}
  const crateId=await frames[0].evaluate(()=>WorldObjectRuntime.find('workspace','GravityCrate',true,false));
  await frames[1].evaluate(({id,owner})=>TriancleTeamRuntime.remote('GravityGun',{action:'grab',partId:id,requestId:1,userId:owner}),{id:crateId,owner});
  await frames[1].waitForFunction(()=>gravityReplies.some(r=>r.requestId===1&&!r.held));
  assert.equal(await frames[0].evaluate(id=>WorldObjectRuntime.snapshot()[id].Anchored,crateId),true);
  await a.page.keyboard.press('q');
  await frames[0].waitForFunction(()=>gravityReplies.some(r=>r.requestId===2&&!r.held));
  for(const frame of frames)await frame.waitForFunction(id=>{const p=WorldObjectRuntime.snapshot()[id];return !p.Anchored&&p.CanCollide},crateId);
  // Keep the dropped prop out of the subsequent avatar movement check.
  await frames[0].evaluate(()=>TriancleTeamRuntime.remote('MoveAssembly',{action:'clearProp'}));
  await frames[0].waitForFunction(()=>scriptVar(guiLayerMap,'GravityCleared')==='yes');
  console.log('Gravity gun checks passed: viewport picking, client aiming, replicated lifting, exclusive ownership, authenticated identity and drop/restored physics.');
  await frames[0].evaluate(()=>TriancleTeamRuntime.remote('LightingProbe',{}));
  for(const frame of frames)await frame.waitForFunction(()=>WorldObjectRuntime.snapshot().lighting.ClockTime===19&&scene.fog.near===25);
  await frames[0].evaluate(async()=>startCodeScript({name:'LocalLighting',class:'LocalScript',code:'local ok=pcall(function() game:GetService("ServerScriptService") end);assert(not ok,"Private service must reject client access");game.Lighting.ClockTime=10;game.Lighting.FogColor="#123456";game.setVar("LocalLightingReady","yes")'},guiLayerMap));
  await frames[0].waitForFunction(()=>scriptVar(guiLayerMap,'LocalLightingReady')==='yes'&&scene.fog.color.getHexString()==='123456');
  assert.equal(await frames[1].evaluate(()=>WorldObjectRuntime.snapshot().lighting.ClockTime),19);
  assert.notEqual(await frames[1].evaluate(()=>scene.fog.color.getHexString()),'123456');
  await frames[0].locator('[data-name="AdminPanel"]').waitFor({state:'visible'});
  assert.equal(await frames[1].locator('[data-name="AdminPanel"]').isVisible(),false);
  for(const frame of frames){await frame.evaluate(async owner=>{
    await runScriptStack([{type:'setVarUserId',args:{var:'BlockId'}},{type:'ifUserId',args:{userId:owner},body:[{type:'setVar',args:{var:'BlockAdmin',value:'yes'}}],elseBody:[{type:'setVar',args:{var:'BlockAdmin',value:'no'}}]},
      {type:'ifUserInList',args:{userIds:owner+', '+scriptingUserId()},body:[{type:'setVar',args:{var:'BlockListed',value:'yes'}}]}],guiLayerMap,{stop:false});
  },owner);assert.equal(await frame.evaluate(()=>scriptVar(guiLayerMap,'BlockId')),await frame.evaluate(()=>scriptingUserId()));assert.equal(await frame.evaluate(()=>scriptVar(guiLayerMap,'BlockListed')),'yes')}
  assert.equal(await frames[0].evaluate(()=>scriptVar(guiLayerMap,'BlockAdmin')),'yes');assert.equal(await frames[1].evaluate(()=>scriptVar(guiLayerMap,'BlockAdmin')),'no');
  await frames[0].waitForFunction(()=>scriptVar(guiLayerMap,'MyId')===scriptingUserId());await frames[1].waitForFunction(()=>scriptVar(guiLayerMap,'MyId')===scriptingUserId());
  await frames[1].evaluate(owner=>NET.ws.send(JSON.stringify({t:'teamEvent',kind:'click',name:'AdminAction',userId:owner})),owner);
  await frames[0].locator('[data-name="AdminAction"]').click();
  await frames[1].waitForFunction(()=>String(scriptVar(guiLayerMap,'Protected'))==='1');
  for(const frame of frames){await frame.locator('[data-name="Buy"]').click();await frame.locator('[data-buy]').click();await frame.waitForFunction(id=>Gamepasses.owns(id),pass)}
  await frames[1].waitForFunction(()=>PART_MESHES.get('Drop').position.y<3);
  assert.equal((await db.query('select count(*) n from gamepass_inventory')).rows[0].n,0);
  await frames[0].evaluate(()=>{keys.KeyD=true});
  try{await frames[1].waitForFunction(()=>[...players.values()].some(p=>!p.local&&p.target&&p.target.x>5))}catch(e){console.error('Movement diagnostics',runtimeLogs,await frames[0].evaluate(()=>({position:player.pos.toArray(),keys,alive:player.alive,status:NET.status,menu:uiOpen()})));throw e}finally{await frames[0].evaluate(()=>{keys.KeyD=false})}
  await a.page.evaluate(()=>StudioEditor.close(false));await wait(a.page,()=>!StudioTeam.isActive());assert.equal(await b.page.evaluate(()=>StudioPlay.isPlaying()),true);
  await b.page.evaluate(()=>StudioEditor.stopPlay());
  // Owner leaves; guest keeps editing and can return with the owner offline.
  assert.equal(await a.page.evaluate(()=>StudioTeam.isActive()),false);
  await b.page.evaluate(()=>StudioEditor.pluginSetPart('Shared','X',88));await b.page.evaluate(()=>StudioTeam.flush());
  await b.page.reload({waitUntil:'networkidle'});await install(b.page);assert.equal((await sharedPart(b.page,'Shared'))[3],88);
  await b.page.evaluate(()=>StudioEditor.close(false));await wait(b.page,()=>!StudioTeam.isActive());
  await b.page.locator('[data-nav="teams"]').click();assert.equal(await b.page.locator('#stGrid .rsCardBtn[data-open]').count(),1);
  await b.page.locator('[data-nav="experiences"]').click();assert.equal(await b.page.locator('#stGrid .rsCardBtn[data-open]').count(),0);
  await b.page.locator('[data-nav="teams"]').click();await b.page.locator('#stGrid .rsCardBtn[data-open]').click();await wait(b.page,()=>StudioTeam.isActive());
  await a.page.evaluate(id=>StudioTeam.joinSession(id),team.id);await wait(a.page,()=>StudioEditor.pluginGetPart('Shared','X')===88);
  if(process.env.TRIANCLE_TEST_SCREENSHOTS){fs.mkdirSync(process.env.TRIANCLE_TEST_SCREENSHOTS,{recursive:true});await b.page.screenshot({path:path.join(process.env.TRIANCLE_TEST_SCREENSHOTS,'team-create.png')})}
  // Solo preview executes author code in a private native room, not in the iframe.
  await a.page.evaluate(()=>{StudioEditor.close(false);const g=studioNewGame('Native solo');g.map.workspaceScripts=[{id:'solo',name:'SoloServer',class:'Script',mode:'code',code:'game.changeVar("NativeSolo",1) game.onCharacterAdded(function(c) c.Head.Color="#123456" end)'}];StudioEditor.open(g);StudioEditor.startPlay()});
  await wait(a.page,()=>!!document.querySelector('.stPlayFrame')?.contentWindow?.__SERVER_RUNTIME__);
  const solo=a.page.frames().find(f=>f.url().includes('playtest=1'));
  await solo.waitForFunction(()=>NET.status==='online'&&String(scriptVar(guiLayerMap,'NativeSolo'))==='1');
  await solo.waitForFunction(()=>localAvatar.rig.Head.children[0].material.color.getHexString()==='123456');
  await a.page.evaluate(()=>StudioEditor.stopPlay());
  await require('./playtest-presentation.cjs')(a.page,()=>{let unlock;admissionGate=new Promise(resolve=>{unlock=resolve});return()=>{admissionGate=null;unlock()}});
  const delayed=await actor(owner,true);await require('./playtest-movement.cjs')(delayed.page);await delayed.context.close();
  // Public players download a sanitized map. The server independently loads the
  // private source and never accepts a client's replacement code or world state.
  const publishedMap=(await rpc(owner,'studio_team_snapshot',{p_team:team.id})).play.map;
  const publishedPass='44444444-4444-4444-8444-444444444444';
  publishedMap.workspaceScripts.push({id:'purchaseProof',class:'Script',mode:'code',code:'game.onGamepassPurchased("'+publishedPass+'",function() game.setVar("VerifiedPurchase",game.userId()) end)'});
  await db.query('insert into custom_games(id,created_by,name,owner_name,map,max_players) values($1,$2,$3,$4,$5,12)',['cruntime',owner,'Secure runtime','Owner',JSON.stringify(publishedMap)]);
  await db.query('insert into gamepasses(id,game_id,name,price) values($1,$2,$3,10)',[publishedPass,'cruntime','Secure pass']);
  const publicMap=JSON.parse((await as(builder,"select map from custom_games where id='cruntime'")).rows[0].map);
  assert.equal(JSON.stringify(publicMap).includes('PRIVATE_SERVICE_SOURCE_SENTINEL'),false);
  assert.equal(JSON.stringify(publicMap).includes('PrivateServerFolder'),false);
  assert.equal(JSON.stringify(publicMap).includes('SERVER_PRIVATE_SENTINEL'),false);
  const c=await actor(stranger);await c.page.goto(baseURL+'/index.html',{waitUntil:'networkidle'});
  await c.page.evaluate(map=>{acct.user=testUser;acct.username='Stranger';const g=addCustomEntry('cruntime','Secure runtime','Owner','','',map);curGame=g;startGame(true)},publicMap);
  await c.page.waitForFunction(()=>inGame&&NET.status==='online');await c.page.waitForFunction(()=>String(scriptVar(guiLayerMap,'Starts'))==='1'&&scriptVar(guiLayerMap,'RigReady')==='yes');
  assert.equal(await c.page.evaluate(()=>InstanceTree.nodes(curGame.map).filter(n=>n.class==='Script').every(n=>!n.code&&!n.blocks)),true);
  await c.page.evaluate(pass=>{NET.ws.send(JSON.stringify({t:'teamEvent',kind:'gamepass',name:pass,owned:true}));NET.ws.send(JSON.stringify({t:'rigSet',userId:scriptingUserId(),id:'Head',prop:'Color',value:'#ff0000'}));TriancleTeamRuntime.remote('Unregistered',{value:'bad'});},publishedPass);
  // Send an acknowledged remote after the rejected requests; this observes a
  // later server tick without depending on an arbitrary sleep.
  await c.page.evaluate(()=>TriancleTeamRuntime.remote('SecureAction',{action:'wave',userId:'forged'}));
  await c.page.waitForFunction(()=>scriptVar(guiLayerMap,'VerifiedActor')===scriptingUserId());
  assert.notEqual(await c.page.evaluate(()=>scriptVar(guiLayerMap,'VerifiedPurchase')),stranger);
  assert.equal(await c.page.evaluate(()=>localAvatar.rig.Head.children[0].material.color.getHexString()),'40ccaa');
  await db.query('insert into gamepass_inventory(user_id,pass_id) values($1,$2)',[stranger,publishedPass]);
  await c.page.evaluate(pass=>NET.ws.send(JSON.stringify({t:'teamEvent',kind:'gamepass',name:pass})),publishedPass);await c.page.waitForFunction(()=>scriptVar(guiLayerMap,'VerifiedPurchase')===scriptingUserId());
  const injected=await b.page.evaluate(({token})=>new Promise((resolve,reject)=>{
    const ws=new WebSocket(location.origin.replace('http','ws'));ws.onopen=()=>ws.send(JSON.stringify({t:'gameJoin',token,gameId:'cruntime',map:{parts:[],workspaceScripts:[{class:'Script',mode:'code',code:'game.setVar("Injected",true)'}]}}));
    const timer=setTimeout(()=>{ws.close();reject(Error('published join timeout'))},10000);
    ws.onmessage=e=>{const p=JSON.parse(e.data);if(p.t==='teamState'&&p.vars.Starts){clearTimeout(timer);ws.close();resolve(p.vars)}};
  }),{token:builder});assert.equal(injected.Injected,undefined);assert.equal(String(injected.Starts),'1');
  console.log('Server runtime checks passed: native solo/published execution, private sources/variables, authenticated remotes, targeted replies, replicated rigs/welds, forged rig/source/purchase rejection and verified ownership.');
  console.log('Studio services checks passed: hierarchy roots, Lighting controls/live preview, concurrent property sync, server scripting, private contents and replicated Lighting changes.');
  assert.deepEqual(errors,[]);
  console.log('Team browser checks passed: durable concurrent editing/recovery, script leases, separate team project tab, camera buddies, Rust-authenticated team rooms, one server script execution, shared physics/movement, isolated admin UI, Code/Blocks account IDs, forged-ID rejection and private test gamepasses.');
 }finally{await browser.close();server.kill();await new Promise(r=>authServer.close(r));await db.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

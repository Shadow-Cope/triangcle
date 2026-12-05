/* Isolated Edge contexts simulate the separate website and Studio app stores.
   Uses the same optional Playwright dependency as the gamepass browser checks. */
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(process.env.TRIANCLE_TEST_NODE_MODULES ? path.join(process.env.TRIANCLE_TEST_NODE_MODULES,"playwright") : "playwright");
const baseURL=process.env.TRIANCLE_TEST_BASE_URL || "http://localhost:3000";
const owner="11111111-1111-4111-8111-111111111111", other="22222222-2222-4222-8222-222222222222";
const db={studio_games:[],custom_games:[],gamepasses:[]};
let offline=false;
function execute(request) {
  if(offline) return {error:{message:"offline"}};
  if(request.rpc) {
    if(request.rpc!=="update_studio_game_details") return {data:null};
    const a=request.args,row=db.studio_games.find(g=>g.id===a.p_id&&g.created_by===request.user);
    if(!row) return {error:{message:"game_not_owned"}};
    const patch={name:a.p_name,owner_name:a.p_owner_name,description:a.p_description,max_players:a.p_max_players,updated_at:new Date().toISOString()};
    if(a.p_icon!==null) patch.icon=a.p_icon;
    Object.assign(row,patch);
    const live=db.custom_games.find(g=>g.id===row.id);if(live)Object.assign(live,patch);
    return {data:structuredClone(row)};
  }
  const rows=db[request.table] || [];
  let matches=rows.filter(row=>request.filters.every(([k,v])=>row[k]===v));
  if(request.operation==="insert") {
    const row={id:crypto.randomUUID(),created_at:new Date().toISOString(),updated_at:new Date().toISOString(),...request.payload};
    if(rows.some(r=>r.id===row.id))return {error:{message:"duplicate key"}};
    rows.push(row);matches=[row];
  }
  if(request.operation==="update")matches.forEach(row=>Object.assign(row,request.payload,{updated_at:new Date().toISOString()}));
  if(request.operation==="delete")db[request.table]=rows.filter(r=>!matches.includes(r));
  if(request.single)return matches.length===1?{data:structuredClone(matches[0])}:request.maybe?{data:null}:{error:{message:"row not found"}};
  return {data:structuredClone(matches)};
}
async function install(page,user,studio) {
  await page.evaluate(async({user,studio})=>{
    window.testDraftUser=user;
    const client={auth:{getSession:async()=>({data:{session:{user:{id:window.testDraftUser}}}})},
      rpc:(rpc,args)=>window.draftDB({rpc,args,user:window.testDraftUser}),
      from(table){
        const request={table,filters:[],operation:"read",user:window.testDraftUser};
        const q={select(){return q},eq(k,v){request.filters.push([k,v]);return q},order(){return q},insert(payload){Object.assign(request,{operation:"insert",payload});return q},update(payload){Object.assign(request,{operation:"update",payload});return q},delete(){request.operation="delete";return q},then(a,b){return window.draftDB(request).then(a,b)},single(){return window.draftDB({...request,single:true})},maybeSingle(){return window.draftDB({...request,single:true,maybe:true})}};
        return q;
      }};
    window.testDraftClient=client;
    if(studio) {
      StudioAuth.client=()=>client;StudioAuth.user=()=>({id:window.testDraftUser});StudioAuth.name=()=>"Builder";
      document.getElementById("stAuth").hidden=true;document.getElementById("stMenu").hidden=false;
      await studioConnect({id:user},client);
    } else {
      getSB=()=>client;acct.user={id:user};acct.username="Builder";
      document.body.classList.remove("boot");document.body.classList.add("home");document.getElementById("home").hidden=false;
      await renderCreate();showTab("create");
    }
  },{user,studio});
}
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try {
    const contexts=await Promise.all([browser.newContext({viewport:{width:1440,height:1000}}),browser.newContext({viewport:{width:1440,height:1000}})]);
    const errors=[];
    for(const context of contexts){await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());await context.exposeBinding("draftDB",(_source,request)=>execute(request));}
    const studio=await contexts[0].newPage(),site=await contexts[1].newPage();
    for(const page of [studio,site])page.on("pageerror",e=>errors.push(e.message));
    await studio.goto(baseURL+"/studio.html",{waitUntil:"networkidle"});
    await studio.waitForFunction(()=>typeof StudioEditor!=="undefined");
    await install(studio,owner,true);
    await studio.locator("#stNew").click();await studio.locator("#stCreateName").fill("Never published");
    await studio.locator("#stCreateForm button[type=submit]").click();
    await studio.waitForFunction(()=>studioLoadAll().length===1 && !studioLoadAll()[0].cloudDirty);
    assert.equal(db.studio_games.length,1);assert.equal(db.custom_games.length,0);
    const id=db.studio_games[0].id,localId=db.studio_games[0].studio_id;
    await site.goto(baseURL+"/",{waitUntil:"networkidle"});await site.waitForFunction(()=>typeof renderCreate==="function");
    await install(site,owner,false);
    await site.locator(`[data-create-game="${id}"]`).click();
    assert.match(await site.locator("#createGameStatus").textContent(),/Private draft/);
    assert.ok(!(await site.locator("#createAddPass").isDisabled()));
    await site.locator("#createName").fill("Edited before publishing");await site.locator("#createDescription").fill("A private work in progress");await site.locator("#createMax").fill("32");await site.locator("#createGameSave").click();
    await site.waitForFunction(()=>document.getElementById("createSaveMsg").textContent==="Changes saved.");
    assert.equal(db.studio_games[0].name,"Edited before publishing");assert.equal(db.custom_games.length,0);
    await site.locator("#createAddPass").click();await site.locator("#createPassName").fill("Draft supporter");await site.locator("#createPassSave").click();
    await site.waitForFunction(()=>document.getElementById("createPassMsg").textContent.startsWith("Gamepass saved"));
    const passId=db.gamepasses[0].id;
    // Saving an already-open Studio map must preserve the newer Create details.
    await studio.evaluate(()=>StudioEditor.save(true));
    await studio.waitForFunction(()=>document.getElementById("stName").value==="Edited before publishing");
    assert.equal(db.studio_games[0].description,"A private work in progress");assert.equal(db.studio_games[0].max_players,32);
    // Simulate reopening Studio on another device with its local cache removed.
    await studio.evaluate(()=>{StudioEditor.close(false);localStorage.clear()});
    await studio.goto(baseURL+"/studio.html?edit="+encodeURIComponent(localId),{waitUntil:"networkidle"});
    await install(studio,owner,true);
    await studio.waitForFunction(()=>StudioEditor.isOpen());
    assert.equal(await studio.locator("#stName").inputValue(),"Edited before publishing");
    await studio.evaluate(()=>StudioEditor.close(false));
    await studio.evaluate(async other=>{window.testDraftUser=other;await studioConnect({id:other},window.testDraftClient)},other);
    assert.equal(await studio.evaluate(()=>studioLoadAll().length),0);
    await site.evaluate(async other=>{testDraftUser=other;acct.user={id:other};await renderCreate()},other);
    assert.equal(await site.locator("[data-create-game]").count(),0);
    // A public snapshot keeps the same project and pass IDs; map autosaves stay private.
    db.custom_games.push({...db.studio_games[0],map:"public-snapshot"});
    await install(site,owner,false);await site.locator(`[data-create-game="${id}"]`).click();
    assert.match(await site.locator("#createGameStatus").textContent(),/Published/);
    assert.equal(await site.locator("[data-create-pass]").count(),1);assert.equal(db.gamepasses[0].id,passId);
    await site.locator("#createName").fill("Updated public details");await site.locator("#createGameSave").click();
    await site.waitForFunction(()=>document.getElementById("createSaveMsg").textContent==="Changes saved.");
    assert.equal(db.custom_games[0].name,"Updated public details");assert.equal(db.custom_games[0].map,"public-snapshot");
    // Existing unscoped drafts migrate once and remain editable when cloud is down.
    offline=true;
    await site.evaluate(async owner=>{
      const old={id:"slegacy",name:"Old local draft",created:1,updated:1,map:{parts:[]}};
      localStorage.setItem(STUDIO_LS,JSON.stringify({slegacy:old}));acct.user={id:owner};testDraftUser=owner;await renderCreate();
    },owner);
    const legacyId=await site.evaluate(()=>studioProjectId("slegacy"));
    await site.locator(`[data-create-game="${legacyId}"]`).click();await site.locator("#createDescription").fill("Still private while offline");await site.locator("#createGameSave").click();
    await site.waitForFunction(()=>document.getElementById("createSaveMsg").textContent.startsWith("Changes saved on this device"));
    assert.equal(await site.evaluate(()=>studioGet("slegacy").description),"Still private while offline");
    await site.evaluate(async other=>{acct.user={id:other};testDraftUser=other;await renderCreate()},other);
    assert.equal(await site.locator("[data-create-game]").count(),0);
    assert.deepEqual(errors,[]);
    console.log("Private draft browser checks passed: Studio auto-save, separate app storage, Create edits/passes before publish, metadata sync, cloud restore/deep links, account isolation, unchanged public maps and offline legacy drafts.");
  } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

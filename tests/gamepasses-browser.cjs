/* Start the local server, then install playwright without saving dependencies.
   TRIANCLE_TEST_NODE_MODULES optionally points to an isolated node_modules. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.TRIANCLE_TEST_NODE_MODULES ? path.join(process.env.TRIANCLE_TEST_NODE_MODULES,"playwright") : "playwright");
const baseURL = process.env.TRIANCLE_TEST_BASE_URL || "http://localhost:3000";
const passId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const screenshots = process.env.TRIANCLE_TEST_SCREENSHOTS;
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const context = await browser.newContext({ viewport:{width:1440,height:1000}, permissions:["clipboard-read","clipboard-write"] });
    // Never use the live project's account or wallet during automated checks.
    await context.route(/https:\/\/[^/]*supabase\.co\//, route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(baseURL, {waitUntil:"networkidle"});
    await page.waitForFunction(()=>typeof showTab === "function" && typeof Gamepasses === "object");
    await page.evaluate(({passId}) => {
      const owner = "11111111-1111-4111-8111-111111111111", buyer = "22222222-2222-4222-8222-222222222222";
      window.passTest = { owner,buyer,userId:owner,bal:500,buyCalls:0,inventory:new Set(),fail:"",purchases:0,
        games:[{id:"game-a",name:"Relay Ascent",owner_name:"Builder",description:"Reach the summit.",max_players:12,created_by:owner,thumb:"assets/img/game-baseplate.png",updated_at:new Date().toISOString()}, {id:"game-b",name:"Moon Garden",owner_name:"Builder",description:"",max_players:20,created_by:owner,updated_at:new Date().toISOString()}],
        passes:[{id:passId,game_id:"game-a",name:"VIP",description:"A permanent supporter perk",price:100,icon:"",on_sale:true}] };
      const t=window.passTest;
      const client = {
        auth:{getSession:async()=>({data:{session:{user:{id:t.userId}}}})},
        rpc:async(name,args)=> {
          if (name==="owns_gamepass") return {data:t.inventory.has(args.p_pass) && t.passes.some(p=>p.id===args.p_pass&&p.game_id===args.p_game)};
          if (name==="buy_gamepass") {
            t.buyCalls++;
            const pass=t.passes.find(p=>p.id===args.p_pass&&p.game_id===args.p_game);
            const reason=t.fail || (!pass||!pass.on_sale?"not_for_sale":t.inventory.has(args.p_pass)?"already_owned":args.p_expected_price!==pass.price?"price_changed":t.bal<pass.price?"insufficient_funds":"");
            if(reason) return {error:{message:reason}};
            t.bal-=pass.price;t.inventory.add(pass.id);return {data:t.bal};
          }
          return {data:null};
        },
        from(table) {
          let filters=[],operation="read",payload=null;
          const execute=()=>{
            let rows=table==="custom_games"?t.games:table==="gamepasses"?t.passes:table==="gamepass_inventory"?[...t.inventory].map(pass_id=>({pass_id,user_id:t.userId})):[];
            if(operation==="insert") {const row={id:crypto.randomUUID(),...payload};rows.push(row);return {data:[structuredClone(row)]};}
            rows=rows.filter(row=>filters.every(([key,value,list])=>list?value.includes(row[key]):row[key]===value));
            if(operation==="update") rows.forEach(row=>Object.assign(row,payload));
            return {data:structuredClone(rows)};
          };
          const q={select(){return q},eq(k,v){filters.push([k,v,false]);return q},in(k,v){filters.push([k,v,true]);return q},order(){return q},update(v){operation="update";payload=v;return q},insert(v){operation="insert";payload=v;return q},then(a,b){return Promise.resolve(execute()).then(a,b)},single(){const r=execute();return Promise.resolve(r.data.length===1?{data:r.data[0]}:{error:{message:"not_for_sale"}})}};
          return q;
        }
      };
      window.passClient=client;getSB=()=>client;
      acct.user={id:owner};acct.username="Builder";
      GAMES.push({id:"game-a",custom:true,def:{name:"Relay Ascent",by:"Builder",about:"Reach the summit.",icon:""},ovr:{}});
      document.body.classList.remove("boot");document.body.classList.add("home");
      document.getElementById("home").hidden=false;
      window.addEventListener("triancle-gamepass-purchased",()=>t.purchases++);
      showTab("create");
    }, {passId});
    await page.waitForSelector("[data-create-game]");
    assert.equal(await page.locator("[data-create-game]").count(),2);
    if(screenshots) {fs.mkdirSync(screenshots,{recursive:true});await page.screenshot({path:path.join(screenshots,"create-dashboard.png")});}
    await page.locator('[data-create-game="game-a"]').click();
    await page.waitForSelector("[data-create-pass]");
    assert.ok(page.url().endsWith("#/create/game-a"));
    await page.locator("#createName").fill("Relay Ascent II");
    await page.locator("#createDescription").fill("");
    await page.locator("#createMax").fill("24");
    await page.locator("#createGameIcon").setInputFiles({name:"game.png",mimeType:"image/png",buffer:fs.readFileSync(path.join(__dirname,"../assets/img/game-baseplate.png"))});
    await page.locator("#createGameSave").click();
    await page.waitForFunction(()=>document.getElementById("createSaveMsg").textContent==="Changes saved.");
    assert.equal(await page.evaluate(()=>passTest.games[0].description),"");
    assert.equal(await page.evaluate(()=>passTest.games[0].max_players),24);
    assert.match(await page.evaluate(()=>GAMES.find(g=>g.id==="game-a").def.icon),/^data:image\/png/);
    await page.locator("#createAddPass").click();
    await page.locator("#createPassName").fill("Supporter");
    await page.locator("#createPassDescription").fill("Thanks for supporting this game!");
    await page.locator("#createPassPrice").fill("150");
    await page.locator("#createPassIcon").setInputFiles({name:"icon.png",mimeType:"image/png",buffer:fs.readFileSync(path.join(__dirname,"../assets/img/game-baseplate.png"))});
    await page.locator("#createPassSave").click();
    await page.waitForFunction(()=>document.getElementById("createPassMsg").textContent.startsWith("Gamepass saved"));
    const createdId=await page.locator("#createPassId").textContent();
    assert.match(createdId,/^[0-9a-f-]{36}$/);
    assert.match(await page.evaluate(()=>passTest.passes[1].icon),/^data:image\/png/);
    await page.locator("#createCopyId").click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),createdId);
    await page.locator("#createPassName").fill("Super Supporter");
    await page.locator("#createPassSale").uncheck();
    await page.locator("#createPassSave").click();
    await page.waitForFunction(()=>document.getElementById("createPassMsg").textContent.startsWith("Gamepass saved"));
    assert.equal(await page.locator("#createPassId").textContent(),createdId);
    assert.equal(await page.evaluate(()=>passTest.passes[1].on_sale),false);
    await page.locator("#createPassCancel").click();
    await page.evaluate(()=>document.getElementById("home").scrollTop=0);
    if(screenshots) await page.screenshot({path:path.join(screenshots,"create-game.png"),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>document.getElementById("home").scrollTop=0);
    assert.ok(await page.evaluate(()=>document.getElementById("tabCreate").scrollWidth<=window.innerWidth));
    if(screenshots) await page.screenshot({path:path.join(screenshots,"create-mobile.png"),fullPage:true});
    await page.setViewportSize({width:1440,height:1000});
    await page.evaluate(()=>routeApply({tab:"mygames",id:"game-a"}));
    await page.waitForFunction(()=>CREATE.selected && CREATE.selected.id==="game-a");
    await page.evaluate(()=>{
      curGame=GAMES.find(g=>g.id==="baseplate");buildWorld(curGame);inGame=true;
      document.body.classList.remove("home");
    });
    const start = test => page.evaluate(test=>{passTest.userId=passTest.buyer;return Gamepasses.start("game-a",test)},test);
    const prompt = () => page.evaluate(id=>{window.pendingPass=Gamepasses.prompt(id)},passId);
    const ready = () => page.waitForFunction(()=>{const b=document.querySelector(".passOverlay [data-buy]");return b&&!b.disabled});
    await start(true);await prompt();await ready();
    assert.match(await page.locator(".passPromptMsg").textContent(),/test purchase/);
    if(screenshots) await page.screenshot({path:path.join(screenshots,"gamepass-test.png")});
    await page.locator(".passOverlay [data-cancel]").click();
    assert.equal(await page.evaluate(()=>window.pendingPass),false);
    assert.equal(await page.evaluate(()=>passTest.purchases),0);
    await prompt();await ready();await page.locator(".passOverlay [data-buy]").click();
    assert.equal(await page.evaluate(()=>window.pendingPass),true);
    assert.equal(await page.evaluate(id=>Gamepasses.owns(id),passId),true);
    assert.equal(await page.evaluate(()=>passTest.buyCalls),0);
    assert.equal(await page.evaluate(()=>passTest.inventory.size),0);
    await prompt();await page.waitForFunction(()=>document.querySelector(".passPromptMsg").textContent.includes("already own"));
    assert.ok(await page.locator(".passOverlay [data-buy]").isDisabled());
    await page.locator(".passOverlay [data-cancel]").click();
    await start(true);assert.equal(await page.evaluate(id=>Gamepasses.owns(id),passId),false);
    await page.evaluate(()=>Gamepasses.start("game-b",true));await prompt();
    await page.waitForFunction(()=>document.querySelector(".passPromptBody").textContent==="Gamepass unavailable");
    assert.ok(await page.locator(".passOverlay [data-buy]").isDisabled());
    await page.locator(".passOverlay [data-cancel]").click();
    await start(false);await prompt();await ready();
    await page.evaluate(()=>passTest.fail="insufficient_funds");
    await page.locator(".passOverlay [data-buy]").click();
    await page.waitForFunction(()=>document.querySelector(".passPromptMsg").textContent.includes("enough Shapes"));
    assert.equal(await page.evaluate(id=>Gamepasses.owns(id),passId),false);
    await page.evaluate(()=>passTest.fail="price_changed");
    await page.locator(".passOverlay [data-buy]").click();
    await page.waitForFunction(()=>document.querySelector(".passPromptMsg").textContent.includes("price changed"));
    assert.ok(await page.locator(".passOverlay [data-buy]").isDisabled());
    await page.locator(".passOverlay [data-cancel]").click();
    await page.evaluate(()=>passTest.fail="");await prompt();await ready();
    assert.doesNotMatch(await page.locator(".passPromptMsg").textContent(),/test purchase/);
    await page.locator(".passOverlay [data-buy]").click();
    assert.equal(await page.evaluate(()=>window.pendingPass),true);
    assert.equal(await page.evaluate(()=>WAL.bal),400);
    await start(false);assert.equal(await page.evaluate(id=>codeAction("ownsGamepass",id),passId),true);
    // Run the actual visual stack and purchase event hat.
    await start(true);
    await page.evaluate(id=>{
      // Browser callbacks belong to LocalScripts. Native Script purchase
      // verification is exercised by the server runtime integration test.
      window.passMap={vars:{},workspaceScripts:[{class:"Script",blocks:[{type:"onGamepassPurchased",args:{passId:id}},{type:"setVar",args:{var:"browserServer",value:"bad"}}]},{class:"LocalScript",blocks:[{type:"onGamepassPurchased",args:{passId:id}},{type:"setVar",args:{var:"perk",value:"yes"}}]}]};
      runScripts(window.passMap);
      window.passStack=runScriptStack([{type:"promptGamepass",args:{passId:id}},{type:"ifOwnsGamepass",args:{passId:id},body:[{type:"setVar",args:{var:"owned",value:"yes"}}],elseBody:[]}],window.passMap,{stop:false});
    },passId);
    await ready();await page.locator(".passOverlay [data-buy]").click();
    await page.evaluate(()=>window.passStack);
    assert.equal(await page.evaluate(()=>scriptVar(window.passMap,"owned")),"yes");
    assert.equal(await page.evaluate(()=>scriptVar(window.passMap,"perk")),"yes");
    assert.equal(await page.evaluate(()=>scriptVar(window.passMap,"browserServer")),"");
    // Execute real Luau event callbacks through the production bootstrap.
    await start(true);
    await page.evaluate(async id=>{
      guiLayerMap=window.passMap;
      await startCodeScript({name:"Pass test",class:"LocalScript",mode:"code",code:`game.onTouch("VIPPad", function() game.promptGamepass("${id}") end)\ngame.onClick("BuyVIP", function() game.promptGamepass("${id}") end)\ngame.onGamepassPurchased("${id}", function() if game.ownsGamepass("${id}") then game.setVar("luaPerk", "yes") end end)`},window.passMap);
      codePush("touch","VIPPad");
    },passId);
    await ready();await page.locator(".passOverlay [data-buy]").click();
    await page.waitForFunction(()=>scriptVar(window.passMap,"luaPerk")==="yes");
    await start(true);await page.evaluate(()=>codePush("click","BuyVIP"));await ready();
    await page.locator(".passOverlay [data-cancel]").click();
    // Embed the actual Studio play component and verify the published ID reaches
    // the real ?playtest=1 boot, including Escape and Stop resetting test ownership.
    await page.addScriptTag({url:baseURL+"/js/studio/play.js"});
    await page.addStyleTag({content:".stPlayFrame{position:absolute;inset:0;width:100%;height:100%;border:0}"});
    await page.evaluate(()=>{
      window.playOptions={gameId:"game-a",name:"Studio pass check",map:{spawn:[0,3,0],parts:[[64,2,64,0,-1,0,[1,0,0,0,1,0,0,0,1],0x636262,0,1,1]]}};
      const viewport=document.createElement("div");viewport.id="testViewport";viewport.style.cssText="position:fixed;inset:0;z-index:50000;background:black";document.body.appendChild(viewport);
      window.playOptions.viewport=viewport;StudioPlay.start(window.playOptions);
    });
    let iframe=page.frames().find(f=>f.url().includes("playtest=1"));
    if(!iframe) {await page.waitForEvent("framenavigated",{predicate:f=>f.url().includes("playtest=1")});iframe=page.frames().find(f=>f.url().includes("playtest=1"));}
    await iframe.waitForFunction(()=>window.__PLAYTEST__ && typeof curGame!=="undefined" && curGame.id==="game-a");
    await iframe.evaluate(async id=>{getSB=()=>parent.passClient;await Gamepasses.start(curGame.id,window.__PLAYTEST__);codeAction("promptGamepass",id)},passId);
    await iframe.waitForFunction(()=>{const b=document.querySelector("[data-buy]");return b&&!b.disabled});
    const callsBefore=await page.evaluate(()=>passTest.buyCalls);
    await iframe.locator("[data-buy]").click();
    assert.equal(await iframe.evaluate(id=>Gamepasses.owns(id),passId),true);
    assert.equal(await page.evaluate(()=>passTest.buyCalls),callsBefore);
    await iframe.evaluate(id=>{Gamepasses.prompt(id)},passId);
    await iframe.waitForFunction(()=>document.querySelector(".passPromptMsg").textContent.includes("already own"));
    await iframe.locator("[data-cancel]").press("Escape");
    assert.equal(await page.evaluate(()=>StudioPlay.isPlaying()),true);
    await iframe.locator("body").press("Escape");
    await page.waitForFunction(()=>!StudioPlay.isPlaying());
    await page.evaluate(()=>StudioPlay.start(window.playOptions));
    await page.waitForEvent("framenavigated",{predicate:f=>f.url().includes("playtest=1")});
    iframe=page.frames().find(f=>f.url().includes("playtest=1"));
    await iframe.waitForFunction(()=>window.__PLAYTEST__ && typeof curGame!=="undefined" && curGame.id==="game-a");
    assert.equal(await iframe.evaluate(id=>Gamepasses.owns(id),passId),false);
    await page.evaluate(()=>StudioPlay.stop());
    const docs=await context.newPage();
    await docs.goto(baseURL+"/studio-docs.html#gamepasses");
    await docs.locator("#dcApiSearch").fill("gamepass");
    assert.equal(await docs.locator(".dcApi").count(),3);
    await docs.locator("#dcBlockSearch").fill("gamepass");
    assert.equal(await docs.locator("#dcBlockBody tr").count(),3);
    assert.deepEqual(errors,[]);
    console.log("Edge gamepass checks passed: Create metadata, icon upload, pass create/edit/IDs, mobile layout, old routes, test isolation/reset, cancellation, live errors/payment/persistence, visual blocks, real Luau touch/click/purchase events, and the Studio playtest iframe.");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});

const assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs"),{randomUUID}=require("node:crypto");
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,"playwright"):"playwright");
const baseURL=process.env.TRIANCLE_TEST_BASE_URL||"http://localhost:3000",owner="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
let rows=[],failUpload=false,balance=100,treasury=0;const files=new Map();
function backend(r){
  if(r.rpc==='get_wallet')return {data:balance};
  if(r.storage==="upload"){
    if(failUpload)return {error:{message:"Test upload failed"}};
    assert.equal(r.options.contentType,"image/png");assert.equal(r.options.upsert,false);
    files.set(r.path,Buffer.from(r.base64,"base64"));return {data:{path:r.path}};
  }
  if(r.storage==="remove"){r.paths.forEach(p=>files.delete(p));return {data:[]}}
  if(r.table!=="creator_images")return {data:[]};
  let matches=rows.filter(row=>r.filters.every(([k,v])=>row[k]===v)&&(!r.before||row[r.before[0]]<r.before[1]));
  if(r.operation==="insert"){if(balance<10)return {error:{message:'insufficient_funds'}};balance-=10;const row={created_at:new Date().toISOString(),...r.payload,upload_fee:10};rows.push(row);matches=[row]}
  if(r.operation==="update")matches.forEach(row=>{if(!row.ready&&r.payload.ready)treasury+=10;Object.assign(row,r.payload)});
  if(r.operation==="delete"){matches.forEach(row=>{if(!row.ready)balance+=10});rows=rows.filter(row=>!matches.includes(row))}
  if(r.single)return matches.length===1?{data:structuredClone(matches[0])}:{error:{message:"not found"}};
  return {data:structuredClone(matches)};
}
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:["clipboard-read","clipboard-write"]});
    await context.exposeBinding("imageDB",(_source,r)=>backend(r));
    await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());
    await context.route("**/storage/v1/object/public/creator-images/**",r=>{const bytes=files.get(new URL(r.request().url()).pathname.split('/').pop());return bytes?r.fulfill({contentType:"image/png",body:bytes}):r.fulfill({status:404})});
    const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
    await page.goto(baseURL,{waitUntil:"networkidle"});await page.waitForFunction(()=>typeof showTab==="function");
    await page.evaluate(owner=>{
      const client={rpc:rpc=>imageDB({rpc}),storage:{from(){return {upload:async(path,blob,options)=>{const bytes=new Uint8Array(await blob.arrayBuffer());let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);return imageDB({storage:"upload",path,base64:btoa(binary),options})},remove:paths=>imageDB({storage:"remove",paths})}}},
        from(table){const r={table,filters:[],operation:"read"};const q={select(){return q},eq(k,v){r.filters.push([k,v]);return q},lt(k,v){r.before=[k,v];return q},limit(){return q},order(){return q},insert(payload){Object.assign(r,{operation:"insert",payload});return q},update(payload){Object.assign(r,{operation:"update",payload});return q},delete(){r.operation="delete";return q},then(a,b){return imageDB(r).then(a,b)},single(){return imageDB({...r,single:true})}};return q}};
      getSB=()=>client;acct.user={id:owner};acct.username="Builder";
      document.body.classList.remove("boot");document.body.classList.add("home");document.getElementById("home").hidden=false;
      showTab("create");
    },owner);
    await page.locator("#createImagesNav").click();
    assert.ok(page.url().endsWith("#/create/images"));
    assert.ok(await page.locator("#createDashboard").isHidden());
    const fixture=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=128;c.height=64;const x=c.getContext("2d");x.fillStyle="#ffbf2f";x.fillRect(32,16,64,32);return c.toDataURL("image/png").split(',')[1]});
    await page.locator("#createImageFile").setInputFiles({name:"Banner.png",mimeType:"image/png",buffer:Buffer.from(fixture,"base64")});
    assert.equal(await page.locator("#createImageName").inputValue(),"Banner");
    assert.match(await page.locator('#createImageUpload').textContent(),/10 Shapes/);
    await page.locator("#createImageUpload").click();
    await page.waitForFunction(()=>document.getElementById("createImageUploadMsg").textContent==="Image uploaded.");
    assert.equal(rows.length,1);const id=rows[0].id;assert.equal(rows[0].ready,true);assert.equal(rows[0].width,128);assert.equal(rows[0].height,64);
    await page.waitForFunction(()=>WAL.bal===90);assert.equal(balance,90);assert.equal(treasury,10);
    assert.equal(await page.locator("[data-copy-image]").count(),1);
    await page.locator("[data-copy-image]").click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),id);
    const pixels=await page.evaluate(async id=>{const response=await fetch(ImageAssets.source(id)),bitmap=await createImageBitmap(await response.blob());const c=document.createElement("canvas");c.width=128;c.height=64;const x=c.getContext("2d");x.drawImage(bitmap,0,0);bitmap.close();return {alpha:x.getImageData(0,0,1,1).data[3],inside:x.getImageData(64,32,1,1).data[0]}},id);
    assert.equal(pixels.alpha,0);assert.equal(pixels.inside,255);
    if(process.env.TRIANCLE_TEST_SCREENSHOTS){fs.mkdirSync(process.env.TRIANCLE_TEST_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.TRIANCLE_TEST_SCREENSHOTS,"create-images.png")})}
    await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.getElementById("tabCreate").scrollWidth<=window.innerWidth));await page.setViewportSize({width:1440,height:1000});
    await page.evaluate(other=>{acct.user={id:other};return renderCreateImages()},other);assert.equal(await page.locator("[data-copy-image]").count(),0);
    await page.evaluate(owner=>{acct.user={id:owner};return renderCreateImages()},owner);
    await page.locator("#createImageName").fill("Broken");await page.locator("#createImageFile").setInputFiles({name:"bad.svg",mimeType:"image/svg+xml",buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')});
    await page.locator("#createImageUpload").click();assert.match(await page.locator("#createImageUploadMsg").textContent(),/Choose a PNG/);assert.equal(rows.length,1);
    await page.locator("#createImageFile").setInputFiles({name:"oversize.png",mimeType:"image/png",buffer:Buffer.alloc(5*1024*1024+1)});await page.locator("#createImageUpload").click();assert.match(await page.locator("#createImageUploadMsg").textContent(),/up to 5 MB/);
    await page.locator("#createImageFile").setInputFiles({name:"again.png",mimeType:"image/png",buffer:Buffer.from(fixture,"base64")});
    failUpload=true;await page.locator("#createImageUpload").click();await page.waitForFunction(()=>document.getElementById("createImageUploadMsg").textContent==="Test upload failed");assert.equal(rows.length,1);assert.equal(files.size,1);failUpload=false;
    assert.equal(balance,90);assert.equal(treasury,10);
    await page.waitForFunction(()=>!CREATE_IMAGES.busy);
    const abandoned=randomUUID();rows.push({id:abandoned,creator_id:owner,name:'Interrupted',upload_fee:10,ready:false,created_at:new Date(Date.now()-7200000).toISOString()});files.set(abandoned+'.png',Buffer.from(fixture,'base64'));balance-=10;
    await page.evaluate(()=>renderCreateImages());assert.equal(rows.length,1);assert.equal(files.size,1);assert.equal(balance,90);assert.equal(treasury,10);
    balance=9;
    await page.locator('#createImageUpload').click();await page.waitForFunction(()=>document.getElementById('createImageUploadMsg').textContent.includes('need 10 Shapes'));
    assert.equal(balance,9);assert.equal(treasury,10);assert.equal(rows.length,1);assert.equal(files.size,1);
    const studio=await context.newPage();studio.on("pageerror",e=>errors.push(e.message));await studio.goto(baseURL+"/studio.html",{waitUntil:"networkidle"});await studio.waitForFunction(()=>typeof StudioEditor!=="undefined");
    await studio.evaluate(({id,owner})=>{
      studioUseAccount({id:owner},null);document.getElementById("stAuth").hidden=true;
      StudioEditor.open(studioNewGame("Image preview"));
      const screen=StudioEditor.pluginAddGui("ScreenGui","HUD");
      for(const [cls,name,x]of [["ImageLabel","Logo",20],["ImageButton","Shop",320]]){
        StudioEditor.pluginAddGui(cls,name,screen);StudioEditor.pluginSetGui(name,"Size","0,256,0,128");StudioEditor.pluginSetGui(name,"Position",`0,${x},0,40`);StudioEditor.pluginSetGui(name,"Image",id);StudioEditor.pluginSetGui(name,"ScaleType","Fit");
      }
    },{id,owner});
    await studio.waitForFunction(()=>[...document.querySelectorAll(".stGui-ImageLabel img,.stGui-ImageButton img")].filter(img=>img.complete&&img.naturalWidth===128).length===2);
    const map=await studio.evaluate(()=>StudioEditor.game.map);
    await page.evaluate(({map,id})=>{
      acct.user=null;getSB=()=>null;document.body.classList.remove("home");buildRuntimeGui({map});
      codeAction("guiProp","Shop","Image","triancleasset://"+id);
    },{map,id});
    await page.waitForFunction(()=>[...document.querySelectorAll("#gameGui img")].filter(img=>img.complete&&img.naturalWidth===128).length===2);
    await page.evaluate(async id=>{await runScriptStack([{type:"setProp",args:{target:"Logo",prop:"Image",value:id}}],guiLayerMap,{stop:false})},id);
    assert.equal(await page.evaluate(()=>guiLayerMap.gui[0].children.find(n=>n.name==="Logo").props.Image),id);
    assert.equal(await page.evaluate(()=>ImageAssets.source("javascript:alert(1)")),"");
    await studio.evaluate(()=>StudioEditor.startPlay());
    let iframe=studio.frames().find(f=>f.url().includes("playtest=1"));if(!iframe){await studio.waitForEvent("framenavigated",{predicate:f=>f.url().includes("playtest=1")});iframe=studio.frames().find(f=>f.url().includes("playtest=1"))}
    await iframe.waitForFunction(()=>[...document.querySelectorAll("#gameGui img")].filter(img=>img.complete&&img.naturalWidth===128).length===2);
    await studio.evaluate(()=>StudioEditor.stopPlay());
    assert.deepEqual(errors,[]);
    console.log("Image browser checks passed: separate Images route, PNG upload/preview, copy ID, transparency/aspect ratio, account libraries, mobile layout, validation/cleanup, Studio rendering, anonymous runtime, Code/Blocks and playtest iframe.");
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

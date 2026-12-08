const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'playwright'):'playwright');
const base=process.env.TRIANCLE_TEST_BASE_URL||'http://localhost:3000';
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const context=await browser.newContext({viewport:{width:1500,height:1000}});await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/studio.html',{waitUntil:'networkidle'});
 const setup=()=>{studioUseAccount({id:'11111111-1111-4111-8111-111111111111'},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};};
 await page.evaluate(setup);await page.evaluate(()=>StudioEditor.open(studioNewGame('Lighting test')));
 await page.locator('#stTree [data-insert="service:serverScriptService"]').click();await page.locator('#stInsertMenu [data-cls="Script"]').click();
 assert.equal(await page.evaluate(()=>InstanceTree.read(StudioEditor.game.map).service(InstanceTree.nodes(StudioEditor.game.map).find(n=>n.class==='Script').id)),'serverScriptService');
 await page.locator('#stTree [data-service="lighting"]').click();
 const clock=()=>page.locator('#stProps input[type="number"][data-lighting="ClockTime"]');
 await clock().fill('21');await page.locator('#stTree [data-service="lighting"]').click();await page.waitForTimeout(500);
 await clock().fill('22');await page.locator('#stTree [data-service="lighting"]').click();await page.waitForTimeout(500);
 await page.keyboard.press('Control+z');assert.equal(await page.evaluate(()=>StudioEditor.game.map.lighting.ClockTime),21);
 await page.keyboard.press('Control+y');assert.equal(await page.evaluate(()=>StudioEditor.game.map.lighting.ClockTime),22);
 await page.locator('#stTree [data-service="lighting"]').click();
 await page.locator('#stProps input[data-lighting="Ambient"]').fill('#998877');
 assert.equal(await page.evaluate(()=>StudioEditor.game.map.lighting.Ambient),'#998877');
 await page.evaluate(()=>StudioEditor.save(true));const id=await page.evaluate(()=>StudioEditor.game.id);
 await page.reload({waitUntil:'networkidle'});await page.evaluate(setup);await page.evaluate(id=>StudioEditor.open(studioGet(id)),id);
 assert.equal(await page.evaluate(()=>StudioEditor.game.map.lighting.ClockTime),22);
 assert.equal(await page.evaluate(()=>StudioEditor.game.map.lighting.Ambient),'#998877');
 await page.locator('#stTree [data-service="lighting"]').click();
 await clock().fill('14');
 if(process.env.TRIANCLE_TEST_SCREENSHOTS){fs.mkdirSync(process.env.TRIANCLE_TEST_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.TRIANCLE_TEST_SCREENSHOTS,'lighting-properties.png')});}
 assert.deepEqual(errors,[]);console.log('Studio service UI checks passed: inserting server scripts, Lighting sliders/colors, undo/redo and saved settings after reload.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});

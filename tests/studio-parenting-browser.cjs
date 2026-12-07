const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'playwright'):'playwright');
const base=process.env.TRIANCLE_TEST_BASE_URL||'http://localhost:3000';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});try{
  const context=await browser.newContext({viewport:{width:1500,height:1000}});await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/studio.html',{waitUntil:'networkidle'});
  await page.evaluate(()=>{studioUseAccount({id:'11111111-1111-4111-8111-111111111111'},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};StudioEditor.open(studioNewGame('Any parent'))});
  async function add(parent,cls){
   const selector=parent==='starterGui'||parent==='workspace'||parent==='replicatedStorage'?'service:'+parent:'instance:'+parent;
   await page.locator('[data-insert="'+selector+'"]').click();
   await page.locator('#stInsertMenu [data-cls="'+cls+'"]').click();
   return page.evaluate(({parent,cls})=>{const g=InstanceTree.read(StudioEditor.game.map);return (g.children.get(parent)||[]).filter(e=>InstanceTree.classOf(e)===cls).at(-1)?.id},{parent,cls});
  }
  const screen=await add('starterGui','ScreenGui');assert.ok(screen);
  const script=await add(screen,'Script');assert.ok(script,'Script can be inserted directly under ScreenGui');
  const folder=await add(script,'Folder'),model=await add(folder,'Model'),frame=await add(model,'Frame');
  const stroke=await add(frame,'UIStroke'),nestedScreen=await add(stroke,'ScreenGui'),light=await add(nestedScreen,'PointLight'),prompt=await add(light,'ProximityPrompt');
  assert.ok([folder,model,frame,stroke,nestedScreen,light,prompt].every(Boolean));
  assert.ok(await add(prompt,'LocalScript'));
  const part=await page.evaluate(parent=>StudioEditor.pluginAddObject('Part','Nested Part',parent),model);assert.ok(part);
  const button=await page.evaluate(parent=>StudioEditor.pluginAddGui('TextButton','Action',parent),frame);assert.equal(button,'Action');
  assert.equal(await page.evaluate(()=>StudioEditor.pluginSetGui('Action','Text','Working')) ,true);
  await page.locator('[data-device="auto"]').click();
  assert.equal(await page.locator('#stGuiLayer .stGui-TextButton').evaluate(el=>el.firstChild.nodeValue),'Working');
  // Cross-class drag/drop, including former leaf objects.
  const source=page.locator('#stTree [data-container="'+model+'"]'),destination=page.locator('#stTree [data-prompt="'+prompt+'"]');
  // Moving into a descendant is blocked, while unrelated classes are accepted.
  assert.equal(await page.evaluate(({model,prompt})=>StudioEditor.pluginSetParent(model,prompt),{model,prompt}),false);
  const rootScript=await add('replicatedStorage','Script');
  await source.dragTo(page.locator('#stTree [data-gui="'+rootScript+'"]'));
  assert.equal(await page.evaluate(id=>InstanceTree.read(StudioEditor.game.map).entries.get(id).parent,model),rootScript);
  await page.evaluate(({id,screen})=>StudioEditor.pluginSetParent(id,screen),{id:rootScript,screen});
  // Ctrl+D duplicates the whole mixed subtree; deleting one clone preserves the original.
  await page.locator('#stTree [data-gui="'+rootScript+'"]').click();await page.keyboard.press('Control+d');
  let count=await page.evaluate(()=>StudioEditor.game.map.parts.filter(r=>String(r[13]).startsWith('Nested Part')).length);assert.equal(count,2);
  await page.keyboard.press('Delete');assert.equal(await page.evaluate(()=>StudioEditor.game.map.parts.filter(r=>String(r[13]).startsWith('Nested Part')).length),1);
  await page.keyboard.press('Control+z');assert.equal(await page.evaluate(()=>StudioEditor.game.map.parts.filter(r=>String(r[13]).startsWith('Nested Part')).length),2);
  await page.keyboard.press('Control+y');assert.equal(await page.evaluate(()=>StudioEditor.game.map.parts.filter(r=>String(r[13]).startsWith('Nested Part')).length),1);
  const logic=await page.evaluate(()=>StudioEditor.pluginAddScript('LocalScript','NestedLogic','Action','game.text("Action", "Nested script ran")'));
  assert.equal(logic,'NestedLogic');
  await page.evaluate(()=>StudioEditor.save(true));const id=await page.evaluate(()=>StudioEditor.game.id);
  await page.reload({waitUntil:'networkidle'});await page.evaluate(id=>{studioUseAccount({id:'11111111-1111-4111-8111-111111111111'},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};StudioEditor.open(studioGet(id))},id);
  assert.equal(await page.evaluate(id=>InstanceTree.read(StudioEditor.game.map).entries.get(id).parent,rootScript),screen);
  await page.evaluate(()=>StudioEditor.startPlay());await page.waitForFunction(()=>document.querySelector('.stPlayFrame')?.contentWindow?.location.search.includes('playtest=1'));
  const runtime=page.frames().find(f=>f.url().includes('playtest=1'));
  await runtime.waitForFunction(()=>document.querySelector('[data-name="Action"]')?.textContent==='Nested script ran');
  assert.deepEqual(errors,[]);
  console.log('Parenting browser checks passed: ScreenGui insertion, scripts/folders/models/parts/lights/prompts/UI under any object, cross-class drag/drop, cycle prevention, mixed subtree cloning/deletion, undo/redo, save/reload and deeply nested runtime scripts.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

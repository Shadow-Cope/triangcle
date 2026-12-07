const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'playwright'):'playwright');
const base=process.env.TRIANCLE_TEST_BASE_URL||'http://localhost:3000';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});try{
  const context=await browser.newContext({viewport:{width:1500,height:1000}});
  await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());
  const page=await context.newPage(),errors=[],failures=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/studio.html',{waitUntil:'networkidle'});
  await page.evaluate(()=>{studioUseAccount({id:'11111111-1111-4111-8111-111111111111'},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};});
  const seed=[{id:'event',type:'onStart',args:{}},{id:'parent',type:'repeat',args:{n:'3'},body:[{id:'child',type:'wait',args:{n:'1'}}]},{id:'branch',type:'ifUserId',args:{userId:'owner'},body:[],elseBody:[{id:'alternative',type:'wait',args:{n:'2'}}]}];
  async function open(){
   await page.evaluate(seed=>{StudioEditor.closeTeamScript();if(StudioEditor.isOpen())StudioEditor.close(false);const game=studioNewGame('Block regression');game.map.workspaceScripts=[{id:'logic',class:'Script',name:'Logic',mode:'blocks',code:'',props:{},children:[],blocks:seed}];StudioEditor.open(game)},seed);
   await page.locator('#stTree [data-gui="logic"]').click();await page.locator('[data-open-script]').click();await page.locator('#stScriptEditor').waitFor({state:'visible'});
  }
  const input=id=>page.locator('#stScriptStack [data-block="'+id+'"] > .blkRow [data-arg="n"]');
  const script=()=>page.evaluate(()=>InstanceTree.nodes(StudioEditor.game.map).find(n=>n.id==='logic'));
  async function check(name,run){await open();try{await run();console.log('PASS '+name)}catch(e){failures.push(name+': '+e.message);console.error('FAIL '+name+': '+e.message)}}
  await check('nested fields only update their own block',async()=>{await input('child').fill('7');assert.equal((await script()).blocks[1].args.n,'3');assert.equal((await script()).blocks[1].body[0].args.n,'7');await input('alternative').fill('8');assert.deepEqual((await script()).blocks[2].args,{userId:'owner'});});
  await check('selecting and deleting a nested block preserves its parent',async()=>{await page.locator('[data-block="child"] > .blkRow').click({position:{x:12,y:12}});assert.equal(await page.locator('#stScriptStack .blk.isSel').getAttribute('data-block'),'child');await page.keyboard.press('Delete');assert.equal((await script()).blocks[1].body.length,0);assert.equal((await script()).blocks[1].type,'repeat');});
  await check('fields keep saving after an unrelated team refresh',async()=>{await page.evaluate(()=>{const payload=JSON.parse(JSON.stringify({name:StudioEditor.game.name,map:StudioEditor.game.map}));payload.map.parts[0][3]+=5;StudioEditor.applyRemoteGame(payload)});await input('child').fill('9');assert.equal((await script()).blocks[1].body[0].args.n,'9');await page.locator('[data-palette="wait"]').click();assert.equal((await script()).blocks[1].body[0].args.n,'9');});
  await check('undo/redo rebinds the open script and keeps later edits',async()=>{await input('child').fill('11');await page.locator('#stScriptStack').click({position:{x:5,y:5}});await page.keyboard.press('Control+z');assert.equal((await script()).blocks[1].body[0].args.n,'1');assert.equal(await input('child').inputValue(),'1');await page.keyboard.press('Control+y');assert.equal(await input('child').inputValue(),'11');await input('child').fill('12');assert.equal((await script()).blocks[1].body[0].args.n,'12');});
  await check('dragging a block into its own or a descendant else branch is harmless',async()=>{
   await page.evaluate(()=>{const payload=JSON.parse(JSON.stringify({name:StudioEditor.game.name,map:StudioEditor.game.map}));const s=InstanceTree.nodes(payload.map).find(n=>n.id==='logic');s.blocks[2].body.push({id:'nestedBranch',type:'ifUserId',args:{userId:'builder'},body:[],elseBody:[]});StudioEditor.applyRemoteGame(payload)});
   const before=await script();
   for(const owner of ['branch:else','nestedBranch:else'])await page.locator('[data-drop="'+owner+'"]').evaluate(el=>{const dataTransfer=new DataTransfer();dataTransfer.setData('text/plain',JSON.stringify({from:'script',id:'branch'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientY:el.getBoundingClientRect().top}))});
   assert.deepEqual(await script(),before);
  });
  await check('duplicating and undoing a nested block preserves earlier argument edits',async()=>{await input('child').fill('13');await page.locator('[data-block="child"] > .blkRow').click({position:{x:12,y:12}});await page.keyboard.press('Control+d');assert.equal((await script()).blocks[1].body.length,2);await page.keyboard.press('Control+z');assert.equal((await script()).blocks[1].body.length,1);assert.equal(await input('child').inputValue(),'13');await page.keyboard.press('Control+y');assert.equal((await script()).blocks[1].body.length,2);});
  await check('moving an event block never creates an intermediate deletion in undo',async()=>{await input('child').fill('14');await page.locator('#stScriptStack').click({position:{x:5,y:5}});await page.locator('[data-drop="root"]').evaluate(el=>{const dataTransfer=new DataTransfer();dataTransfer.setData('text/plain',JSON.stringify({from:'script',id:'event'}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientY:el.getBoundingClientRect().bottom}))});await page.keyboard.press('Control+z');assert.equal((await script()).blocks[0].id,'event');assert.equal((await script()).blocks[1].body[0].args.n,'1');});
  await check('saved references stay visible when their object or variable is absent',async()=>{
   await page.evaluate(()=>{const payload=JSON.parse(JSON.stringify({name:StudioEditor.game.name,map:StudioEditor.game.map}));const s=InstanceTree.nodes(payload.map).find(n=>n.id==='logic');s.blocks.push({id:'missingGui',type:'onClick',args:{target:'OldButton'}},{id:'missingPart',type:'onTouch',args:{part:'OldPart'}},{id:'missingVar',type:'setVar',args:{var:'OldVariable',value:'1'}});StudioEditor.applyRemoteGame(payload)});
   for(const [id,key,value] of [['missingGui','target','OldButton'],['missingPart','part','OldPart'],['missingVar','var','OldVariable']])assert.equal(await page.locator('[data-block="'+id+'"] > .blkRow [data-arg="'+key+'"]').inputValue(),value);
  });
  await check('block argument text editing and saved drafts retain values',async()=>{await input('child').fill('17');await input('child').press('Backspace');assert.equal((await script()).blocks[1].body.length,1);await input('child').fill('17');await page.evaluate(()=>StudioEditor.save(true));const id=await page.evaluate(()=>StudioEditor.game.id);await page.reload({waitUntil:'networkidle'});await page.evaluate(id=>{studioUseAccount({id:'11111111-1111-4111-8111-111111111111'},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};StudioEditor.open(studioGet(id))},id);assert.equal((await script()).blocks[1].body[0].args.n,'17');});
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  console.log('Visual scripting checks passed: nested arguments/selection/deletion, refreshed script references, undo/redo, typing and save/reload.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'playwright'):'playwright');
const baseURL=process.env.TRIANCLE_TEST_BASE_URL||'http://localhost:3000',owner='11111111-1111-4111-8111-111111111111';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const context=await browser.newContext({viewport:{width:1500,height:1000}}),page=await context.newPage(),errors=[];
  await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());page.on('pageerror',e=>errors.push(e.message));
  await page.goto(baseURL+'/studio.html',{waitUntil:'networkidle'});await page.waitForFunction(()=>typeof StudioEditor!=='undefined');
  await page.evaluate(owner=>{
   studioUseAccount({id:owner},null);document.getElementById('stAuth').hidden=true;
   if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};
   StudioEditor.open(studioNewGame('UI controls'));
   const screen=StudioEditor.pluginAddGui('ScreenGui','HUD');StudioEditor.pluginSetGui(screen,'AutoScale','Off');StudioEditor.pluginSetGui(screen,'IgnoreGuiInset',true);
   const parent=StudioEditor.pluginAddGui('Frame','Panel',screen);StudioEditor.pluginSetGui(parent,'Position','0,120,0,80');StudioEditor.pluginSetGui(parent,'Size','0,440,0,320');StudioEditor.pluginSetGui(parent,'BorderSizePixel',0);
   for(const [name,x,y]of [['Button',20,30],['Sibling',300,210]]){StudioEditor.pluginAddGui('TextButton',name,parent);StudioEditor.pluginSetGui(name,'Position',`0,${x},0,${y}`);StudioEditor.pluginSetGui(name,'Size','0,100,0,50')}
   window.uiNode=name=>{let result;const walk=list=>{for(const n of list||[]){if(n.name===name)result=n;walk(n.children)}};walk(StudioEditor.game.map.gui);return result};
   window.uiElement=name=>document.querySelector('#stGuiLayer [data-gui="'+uiNode(name).id+'"]');
   StudioEditor.pluginSelectGui('Button');
  },owner);
  await page.locator('[data-device="auto"]').click();
  const select=name=>page.evaluate(name=>StudioEditor.pluginSelectGui(name),name);
  const rect=name=>page.evaluate(name=>{const r=uiElement(name).getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}},name);
  const set=(name,prop,value)=>page.evaluate(({name,prop,value})=>StudioEditor.pluginSetGui(name,prop,value),{name,prop,value});
  const props=name=>page.evaluate(name=>uiNode(name).props,name);
  const drag=async(name,dx,dy,{alt=false,handle='',release=true}={})=>{
   const b=handle?await page.evaluate(({name,handle})=>{const r=uiElement(name).querySelector('[data-handle="'+handle+'"]').getBoundingClientRect();return {cx:r.x+r.width/2,cy:r.y+r.height/2}},{name,handle}):await rect(name);
   if(alt)await page.keyboard.down('Alt');await page.mouse.move(b.cx,b.cy);await page.mouse.down();await page.mouse.move(b.cx+dx,b.cy+dy,{steps:5});
   if(release){await page.mouse.up();if(alt)await page.keyboard.up('Alt')}
  };
  const near=(a,b,label)=>assert.ok(Math.abs(a-b)<0.6,`${label}: ${a} vs ${b}`);
  // Real pointer input on a continuous slider, with its numeric field kept in sync.
  const slider=page.locator('input[type=range][data-gp="BackgroundTransparency"]');await slider.scrollIntoViewIfNeeded();const sb=await slider.boundingBox();
  await page.mouse.move(sb.x+sb.width*.2,sb.y+sb.height/2);await page.mouse.down();await page.mouse.move(sb.x+sb.width*.75,sb.y+sb.height/2,{steps:8});await page.mouse.up();
  const transparency=(await props('Button')).BackgroundTransparency;assert.ok(transparency>.6&&transparency<.9);
  assert.equal(Number(await page.locator('input[type=number][data-gp="BackgroundTransparency"]').inputValue()),transparency);
  await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Control+z');assert.equal((await props('Button')).BackgroundTransparency,0);await page.keyboard.press('Control+y');assert.equal((await props('Button')).BackgroundTransparency,transparency);await select('Button');
  const exact=page.locator('input[type=number][data-gp="BackgroundTransparency"]');await exact.fill('0.37');await exact.press('Tab');assert.equal((await props('Button')).BackgroundTransparency,.37);assert.equal(Number(await slider.inputValue()),.37);
  await exact.fill('2');await exact.press('Tab');assert.equal((await props('Button')).BackgroundTransparency,1);assert.equal(await exact.inputValue(),'1');
  await exact.fill('0.2');await exact.press('Tab');
  // Snapping to both axes of the parent creates two visible guides.
  let parent=await rect('Panel'),button=await rect('Button');
  await drag('Button',parent.cx-button.cx+3,parent.cy-button.cy-3,{release:false});
  assert.equal(await page.locator('.stGuiGuide').count(),2);button=await rect('Button');near(button.cx,parent.cx,'center X');near(button.cy,parent.cy,'center Y');
  if(process.env.TRIANCLE_TEST_SCREENSHOTS){fs.mkdirSync(process.env.TRIANCLE_TEST_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.TRIANCLE_TEST_SCREENSHOTS,'studio-ui-guides.png')})}
  await page.mouse.up();assert.equal(await page.locator('.stGuiGuide').count(),0);
  // Alt bypass and the Snap switch both allow precise free positioning.
  await drag('Button',4,4,{alt:true});button=await rect('Button');near(button.cx,parent.cx+4,'Alt bypass X');
  await page.locator('#stUiSnap').click();assert.equal(await page.locator('#stUiSnap').getAttribute('aria-pressed'),'false');await drag('Button',-2,-2);button=await rect('Button');near(button.cx,parent.cx+2,'Snap disabled');await page.locator('#stUiSnap').click();
  // Center buttons use responsive 0.5 scale positions and work with anchors.
  await select('Button');await page.locator('[data-ui-center="x"]').click();await page.locator('[data-ui-center="y"]').click();
  button=await rect('Button');near(button.cx,parent.cx,'Center X command');near(button.cy,parent.cy,'Center Y command');assert.equal((await props('Button')).Position[0],.5);
  // Arrow nudge and Shift+Arrow change only offsets; typing in a property doesn't nudge.
  await page.evaluate(()=>document.activeElement.blur());let before=(await props('Button')).Position;
  await page.keyboard.press('ArrowRight');await page.keyboard.press('Shift+ArrowDown');let after=(await props('Button')).Position;near(after[1],before[1]+1,'arrow X');near(after[3],before[3]+10,'arrow Y');
  await exact.focus();await page.keyboard.press('ArrowLeft');assert.deepEqual((await props('Button')).Position,after);await page.evaluate(()=>document.activeElement.blur());
  // Nearby sibling edges/centers snap independently of parent centering.
  await set('Button','Position','0,20,0,30');let sibling=await rect('Sibling');button=await rect('Button');await drag('Button',sibling.cx-button.cx+3,sibling.y-90-button.y);button=await rect('Button');near(button.cx,sibling.cx,'sibling center');
  await set('Button','Position','0,20,0,30');await select('Button');button=await rect('Button');sibling=await rect('Sibling');
  await drag('Button',sibling.x-(button.x+button.w)-3,0,{handle:'e',release:false});assert.equal(await page.locator('.stGuiGuide-x').count(),1);button=await rect('Button');near(button.x+button.w,sibling.x,'resize sibling edge');await page.mouse.up();
  // Anchored corner resize keeps the opposite corner fixed and preserves size scale.
  await set('Button','AnchorPoint','0.5,0.5');await set('Button','Position','0.5,0,0.5,0');await set('Button','Size','0.2,12,0.1,18');await select('Button');
  before=await rect('Button');const sizeBefore=(await props('Button')).Size;
  await drag('Button',-30,-20,{alt:true,handle:'nw'});after=await rect('Button');near(after.x+after.w,before.x+before.w,'NW fixed right');near(after.y+after.h,before.y+before.h,'NW fixed bottom');near(after.w,before.w+30,'NW width');near(after.h,before.h+20,'NW height');assert.equal((await props('Button')).Size[0],sizeBefore[0]);
  // Escape cancels a drag and removes all guides without committing changes.
  before=await props('Button');await drag('Button',40,20,{release:false});await page.keyboard.press('Escape');await page.mouse.up();assert.deepEqual(await props('Button'),before);assert.equal(await page.locator('.stGuiGuide').count(),0);
  // One drag is one undo operation.
  before=(await props('Button')).Position;await drag('Button',-24,17,{alt:true});after=(await props('Button')).Position;await page.keyboard.press('Control+z');assert.deepEqual((await props('Button')).Position,before);await page.keyboard.press('Control+y');assert.deepEqual((await props('Button')).Position,after);await select('Button');
  // Scaled screen preview + nested UIScale still snap within screen pixels.
  await set('HUD','AutoScale','Fit');await page.locator('[data-device="phone"]').click();await set('Panel','Size','0,600,0,400');
  await page.evaluate(()=>{StudioEditor.pluginAddGui('UIScale','PanelScale','Panel');StudioEditor.pluginSetGui('PanelScale','Scale',.8)});
  await set('Button','AnchorPoint','0,0');await set('Button','Position','0,10,0,20');await set('Button','Size','0,100,0,50');
  parent=await rect('Panel');button=await rect('Button');await drag('Button',parent.cx-button.cx+2,parent.cy-button.cy-2);button=await rect('Button');near(button.cx,parent.cx,'scaled snap X');near(button.cy,parent.cy,'scaled snap Y');
  // Rotated/scaled parents resize in the object's own axes, keeping the opposite handle fixed.
  await set('Panel','Rotation',15);await set('Button','Rotation',12);await set('Button','AnchorPoint','0.5,0.5');await select('Button');
  const handles=()=>page.evaluate(()=>{const point=dir=>{const r=uiElement('Button').querySelector('[data-handle="'+dir+'"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}};return {e:point('e'),w:point('w')}});
  let hh=await handles(),length=Math.hypot(hh.e.x-hh.w.x,hh.e.y-hh.w.y),ux=(hh.e.x-hh.w.x)/length,uy=(hh.e.y-hh.w.y)/length;
  before=hh.w;await drag('Button',20*ux,20*uy,{handle:'e',alt:true});hh=await handles();near(hh.w.x,before.x,'rotated resize fixed X');near(hh.w.y,before.y,'rotated resize fixed Y');
  await set('Panel','Rotation',0);await set('Button','Rotation',0);
  await page.evaluate(()=>{StudioEditor.pluginAddGui('UIAspectRatioConstraint','Ratio','Button');StudioEditor.pluginSetGui('Ratio','AspectRatio',2)});
  await select('Button');await drag('Button',12,4,{handle:'se',alt:true});button=await rect('Button');near(button.w/button.h,2,'resize aspect ratio');
  // Layout-owned positions should never be silently changed by dragging.
  await page.evaluate(()=>StudioEditor.pluginAddGui('UIListLayout','List','Panel'));before=(await props('Button')).Position;await drag('Button',20,20);assert.deepEqual((await props('Button')).Position,before);
  assert.equal(await page.locator('[data-ui-center="x"]').isDisabled(),true);
  await page.evaluate(()=>StudioEditor.pluginDeleteGui('List'));
  await select('HUD');await page.keyboard.press('ArrowRight');await select('PanelScale');await page.keyboard.press('ArrowUp');
  // Image and modifier transparency use the same bounded control.
  await page.evaluate(()=>{StudioEditor.pluginAddGui('ImageLabel','Image','HUD');StudioEditor.pluginSelectGui('Image')});
  await page.locator('input[type=range][data-gp="ImageTransparency"]').fill('0.63');assert.equal((await props('Image')).ImageTransparency,.63);
  await page.evaluate(()=>{StudioEditor.pluginAddGui('UIStroke','Outline','Button');StudioEditor.pluginSelectGui('Outline')});
  await page.locator('input[type=range][data-gp="Transparency"]').fill('0.48');assert.equal((await props('Outline')).Transparency,.48);
  // Part transparency uses the same range + exact number control.
  await page.evaluate(()=>{const name=StudioEditor.pluginAddPart('TestPart',1,0,6,0,4,4,4,'#ffbf2f');StudioEditor.pluginSelectPart(name)});
  const partSlider=page.locator('input[type=range][data-prop="transparency"]');await partSlider.fill('0.46');assert.equal(Number(await page.locator('input[type=number][data-prop="transparency"]').inputValue()),.46);
  await page.locator('#stUiSnap').click();await page.evaluate(()=>StudioEditor.save(true));const gameId=await page.evaluate(()=>StudioEditor.game.id);
  await page.reload({waitUntil:'networkidle'});await page.evaluate(({owner,gameId})=>{studioUseAccount({id:owner},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};StudioEditor.open(studioGet(gameId))},{owner,gameId});
  assert.equal(await page.locator('#stUiSnap').getAttribute('aria-pressed'),'false');
  assert.deepEqual(errors,[]);
  console.log('Studio UI checks passed: live sliders/numeric bounds, parent/sibling guides, Alt/toggle bypass, centering/nudging, anchored resize, cancel/undo, scaled phone preview, managed layouts, part transparency and saved preferences.');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.TRIANCLE_TEST_NODE_MODULES?path.join(process.env.TRIANCLE_TEST_NODE_MODULES,'playwright'):'playwright');
const baseURL=process.env.TRIANCLE_TEST_BASE_URL||'http://localhost:3000',owner='11111111-1111-4111-8111-111111111111';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const context=await browser.newContext({viewport:{width:1500,height:1000}}),page=await context.newPage(),errors=[];
  await context.route(/https:\/\/[^/]*supabase\.co\//,r=>r.abort());page.on('pageerror',e=>errors.push(e.message));
  await page.goto(baseURL+'/studio.html',{waitUntil:'networkidle'});await page.waitForFunction(()=>typeof StudioEditor!=='undefined');
  await page.evaluate(({owner,image})=>{
   studioUseAccount({id:owner},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};
   StudioEditor.open(studioNewGame('VIP layout'));
   const E=StudioEditor,screen=E.pluginAddGui('ScreenGui','HUD');E.pluginSetGui(screen,'AutoScale','Off');E.pluginSetGui(screen,'IgnoreGuiInset',true);
   const add=(cls,name,parent,pos,size)=>{E.pluginAddGui(cls,name,parent);E.pluginSetGui(name,'Position',pos);E.pluginSetGui(name,'Size',size);E.pluginSetGui(name,'BorderSizePixel',0)};
   add('Frame','VIP',screen,'0,60,0,40','0,500,0,600');
   add('TextLabel','Title','VIP','0,50,0,40','0,400,0,100');E.pluginSetGui('Title','Text','VIP:');E.pluginSetGui('Title','TextSize',60);
   add('TextButton','Buy','VIP','0,50,0,220','0,400,0,100');E.pluginSetGui('Buy','Text','Buy');E.pluginSetGui('Buy','TextSize',60);E.pluginSetGui('Buy','AnchorPoint','0.5,0.5');E.pluginSetGui('Buy','Position','0.5,0,0.5,0');
   add('ImageLabel','Icon','VIP','0,150,0,400','0,200,0,160');E.pluginSetGui('Icon','Image',image);E.pluginSetGui('Icon','ScaleType','Fit');
   add('Frame','Nested','VIP','0,350,0,500','0,100,0,60');add('TextLabel','NestedText','Nested','0,10,0,10','0,80,0,40');
   add('Frame','Fixed',screen,'0,650,0,40','0,200,0,200');E.pluginSetGui('Fixed','ScaleChildren',false);add('TextLabel','FixedText','Fixed','0,10,0,10','0,100,0,50');
   add('ScrollingFrame','Scroll',screen,'0,650,0,300','0,200,0,120');E.pluginSetGui('Scroll','CanvasSize','0,200,0,480');E.pluginSetGui('Scroll','CanvasPosition','0,0,0,120');add('TextLabel','ScrolledText','Scroll','0,10,0,140','0,100,0,40');
   window.testNode=name=>{let hit;function walk(list){for(const node of list||[]){if(node.name===name)hit=node;walk(node.children)}}walk(E.game.map.gui);return hit};
   window.testElement=name=>document.querySelector('#stGuiLayer [data-gui="'+testNode(name).id+'"]');
   window.scalingSample=()=>{const result={};for(const name of ['VIP','Title','Buy','Icon','Nested','NestedText','FixedText','ScrolledText']){const r=testElement(name).getBoundingClientRect();result[name]={x:r.x,y:r.y,w:r.width,h:r.height}}return result};
   E.pluginSelectGui('VIP');
  },{owner,image:'data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../assets/img/game-baseplate.png')).toString('base64')});
  await page.locator('[data-device="auto"]').click();
  const near=(a,b,label)=>assert.ok(Math.abs(a-b)<.7,`${label}: ${a} vs ${b}`);
  const first=await page.evaluate(()=>scalingSample());
  const childProps=await page.evaluate(()=>JSON.stringify(testNode('Buy').props));
  const corner=await page.evaluate(()=>{const r=testElement('VIP').querySelector('[data-handle="se"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}});
  await page.keyboard.down('Alt');await page.mouse.move(corner.x,corner.y);await page.mouse.down();await page.mouse.move(corner.x-250,corner.y-300,{steps:10});await page.mouse.up();await page.keyboard.up('Alt');
  let sample=await page.evaluate(()=>scalingSample());near(sample.VIP.w,250,'parent width');near(sample.VIP.h,300,'parent height');
  for(const name of ['Title','Buy','Icon','Nested','NestedText']){near(sample[name].w,first[name].w*.5,name+' width');near(sample[name].h,first[name].h*.5,name+' height');near(sample[name].x-sample.VIP.x,(first[name].x-first.VIP.x)*.5,name+' X');near(sample[name].y-sample.VIP.y,(first[name].y-first.VIP.y)*.5,name+' Y')}
  assert.equal(await page.evaluate(()=>JSON.stringify(testNode('Buy').props)),childProps);
  await page.keyboard.press('Control+z');near((await page.evaluate(()=>scalingSample())).Title.w,first.Title.w,'undo child scale');await page.keyboard.press('Control+y');
  if(process.env.TRIANCLE_TEST_SCREENSHOTS){fs.mkdirSync(process.env.TRIANCLE_TEST_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.TRIANCLE_TEST_SCREENSHOTS,'studio-child-scaling.png')})}
  // Width-only resizing fits the whole group without stretching text or images.
  await page.evaluate(()=>StudioEditor.pluginSetGui('VIP','Size','0,125,0,300'));sample=await page.evaluate(()=>scalingSample());near(sample.Title.w,first.Title.w*.25,'width-only text');near(sample.Title.h,first.Title.h*.25,'proportional height');
  await page.evaluate(()=>StudioEditor.pluginSetGui('VIP','ChildScaleMode','Stretch'));sample=await page.evaluate(()=>scalingSample());near(sample.Title.w,first.Title.w*.25,'stretch width');near(sample.Title.h,first.Title.h*.5,'stretch height');
  await page.evaluate(()=>StudioEditor.pluginSetGui('VIP','ChildScaleMode','Fit'));
  await page.evaluate(()=>{StudioEditor.pluginSetGui('Fixed','Size','0,100,0,100');StudioEditor.pluginSetGui('Scroll','Size','0,100,0,60')});
  sample=await page.evaluate(()=>scalingSample());near(sample.FixedText.w,first.FixedText.w,'fixed child opt out');near(sample.ScrolledText.w,first.ScrolledText.w*.5,'scroll child');
  let scroll=await page.evaluate(()=>{const el=testElement('Scroll').querySelector('.stGuiScroll');return {height:el.scrollHeight,top:el.scrollTop}});near(scroll.height,240,'scaled scroll canvas');near(scroll.top,60,'scaled initial scroll position');
  await page.evaluate(()=>StudioEditor.save(true));const id=await page.evaluate(()=>StudioEditor.game.id);
  await page.reload({waitUntil:'networkidle'});await page.evaluate(({owner,id})=>{studioUseAccount({id:owner},null);document.getElementById('stAuth').hidden=true;if(window.StudioPlugins)StudioPlugins.onGameOpen=()=>{};StudioEditor.open(studioGet(id))},{owner,id});
  const map=await page.evaluate(()=>StudioEditor.game.map);
  assert.deepEqual(map.gui[0].children.find(n=>n.name==='VIP').props.ChildCanvasSize,[500,600]);
  const play=async()=>{await page.evaluate(()=>StudioEditor.startPlay());let frame=page.frames().find(f=>f.url().includes('playtest=1'));if(!frame){await page.waitForEvent('framenavigated',{predicate:f=>f.url().includes('playtest=1')});frame=page.frames().find(f=>f.url().includes('playtest=1'))}await frame.waitForFunction(()=>document.querySelector('#gameGui [data-name="Buy"]'));return frame};
  const frame=await play();
  const runtimeSample=()=>frame.evaluate(()=>{const r={};for(const name of ['VIP','Title','Buy','Icon','NestedText']){const b=document.querySelector('#gameGui [data-name="'+name+'"]').getBoundingClientRect();r[name]={x:b.x,y:b.y,w:b.width,h:b.height}}return r});
  let original=await runtimeSample();await frame.evaluate(()=>codeAction('guiProp','VIP','Size','0,250,0,600'));let resized=await runtimeSample();
  near(resized.Title.w,original.Title.w*2,'playtest width');near(resized.Title.h,original.Title.h*2,'playtest height');near(resized.NestedText.w,original.NestedText.w*2,'nested runtime');
  await frame.evaluate(async()=>{await runScriptStack([{type:'setProp',args:{target:'VIP',prop:'Size',value:'0,125,0,300'}}],guiLayerMap,{stop:false})});resized=await runtimeSample();near(resized.Icon.w,original.Icon.w,'block resize');
  await frame.evaluate(()=>codeAction('scroll','Scroll',0,200));scroll=await frame.evaluate(()=>{const s=document.querySelector('[data-name="Scroll"] .ggScroll');return {height:s.scrollHeight,top:s.scrollTop}});near(scroll.top,100,'runtime design-space scroll');
  // The same published-game renderer works with the stored design canvas.
  const live=await context.newPage();live.on('pageerror',e=>errors.push(e.message));await live.goto(baseURL,{waitUntil:'networkidle'});await live.waitForFunction(()=>typeof buildRuntimeGui==='function');
  await live.evaluate(map=>{document.body.classList.remove('home','boot');getSB=()=>null;buildRuntimeGui({map})},map);
  const liveWidth=await live.evaluate(()=>document.querySelector('[data-name="Title"]').getBoundingClientRect().width);near(liveWidth,100,'published image/text group width');
  await page.evaluate(()=>StudioEditor.stopPlay());
  // Recover a saved pre-upgrade frame whose fixed-pixel content already spills out.
  await page.evaluate(()=>{
    const E=StudioEditor,game=studioNewGame('Legacy resized frame');
    game.map.gui=[{id:'legacy-screen',class:'ScreenGui',name:'HUD',props:{Enabled:true,IgnoreGuiInset:true,AutoScale:'Off'},children:[{
      id:'legacy-frame',class:'Frame',name:'Legacy',props:{Position:[0,40,0,40],Size:[0,240,0,500],AnchorPoint:[0,0],BackgroundColor3:'#333333',BorderSizePixel:0},children:[{
        id:'legacy-title',class:'TextLabel',name:'LegacyTitle',props:{Position:[0,50,0,40],Size:[0,400,0,100],AnchorPoint:[0,0],Text:'VIP:',TextSize:60,BackgroundColor3:'#222222',TextColor3:'#ffffff',BorderSizePixel:0},children:[]
      }]
    }]}];E.close(false);E.open(game);
  });
  const recovered=await page.evaluate(()=>{const frame=document.querySelector('[data-gui="legacy-frame"]').getBoundingClientRect(),child=document.querySelector('[data-gui="legacy-title"]').getBoundingClientRect();return {frame:{left:frame.left,right:frame.right},child:{left:child.left,right:child.right}}});
  assert.ok(recovered.child.left>=recovered.frame.left);assert.ok(recovered.child.right<=recovered.frame.right);
  assert.deepEqual(errors,[]);
  console.log('Child scaling checks passed: parent handles/fields, text/images/nesting, width-only changes, anchors, undo/save/reload, fixed-size opt out, scrolling, Code/Blocks, playtest and published renderer.');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

const assert=require('node:assert/strict');

// Exercise the real Studio iframe before and after native admission. This catches
// regressions hidden by tests that only inspect the final replicated properties.
module.exports=async function checkPresentation(page,holdAdmission){
 for(const scripted of [false,true]){
  const release=holdAdmission();let frame,before,editorLighting;
  try{
   await page.evaluate(scripted=>{
    StudioEditor.close(false);
    if(!window.capturePresentationLighting){
     window.capturePresentationLighting=true;const original=SceneLighting.apply;
     SceneLighting.apply=(scene,renderer,hemi,sun,...args)=>{const result=original(scene,renderer,hemi,sun,...args);window.presentationLighting={sun:sun.intensity,hemi:hemi.intensity,ambient:scene.children.filter(n=>n.type==='AmbientLight').reduce((n,l)=>n+l.intensity,0),exposure:renderer.toneMappingExposure,fog:scene.fog.far};return result;};
    }
    const g=studioNewGame(scripted?'Scripted presentation':'Plain presentation');g.map.workspaceScripts=[];g.map.gui=[];g.map.replicatedStorage=[];StudioEditor.open(g);
    for(const [name,x,color,texture,material]of [['BrickA',20,'#173681','Brick','Plastic'],['BrickB',25,'#173681','Brick','Plastic'],['Studs',30,'#a04018','Studs','Plastic'],['Glass',35,'#40a080','Smooth','Glass'],['Neon',40,'#ef7010','Smooth','Neon']]){
     StudioEditor.pluginAddPart(name,'Block',x,5,12,4,2,4,color);StudioEditor.pluginSetPart(name,'Texture',texture);StudioEditor.pluginSetPart(name,'Material',material);
    }
    StudioEditor.pluginSetPart('Glass','Transparency',.25);
    if(scripted){
     StudioEditor.pluginAddScript('Script','PresentationServer','ServerScriptService','game.setVar("PresentationServer","yes") game.onServerEvent("PresentationColor",function(data) workspace:FindFirstChild("BrickA").Color=data.color end)');
     StudioEditor.pluginAddScript('LocalScript','PresentationClient','workspace','game.setVar("PresentationClient","yes")');
    }
    StudioEditor.startPlay();
   },scripted);
   await page.waitForFunction(()=>document.querySelector('.stPlayFrame')?.contentWindow?.__SERVER_RUNTIME__);
   frame=page.frames().find(f=>f.url().includes('playtest=1'));
   await frame.waitForFunction(()=>inGame&&PART_MESHES.has('BrickA'));
   await frame.evaluate(()=>{
    window.captureMaterials=()=>Object.fromEntries(['BrickA','BrickB','Studs','Glass','Neon'].map(name=>{const mesh=PART_MESHES.get(name);return[name,{scale:mesh.scale.toArray(),mats:[].concat(mesh.material).map(m=>({color:m.color.getHexString(),opacity:m.opacity,roughness:m.roughness,metalness:m.metalness,emissive:m.emissive.getHexString(),texture:m.map?.image?.toDataURL?.()||null}))}]}));
   });
   assert.notEqual(await frame.evaluate(()=>NET.status),'online');
   before=await frame.evaluate(()=>captureMaterials());editorLighting=await page.evaluate(()=>presentationLighting);
  }finally{release();}
  await frame.waitForFunction(()=>NET.status==='online'&&!!CharacterRigs.snapshot(scriptingUserId()));
  assert.deepEqual(await frame.evaluate(()=>captureMaterials()),before,'Server connection must preserve textures, tints, transparency and material presets');
  assert.deepEqual(await frame.evaluate(()=>({sun:sun.intensity,hemi:hemi.intensity,ambient:scene.children.filter(n=>n.type==='AmbientLight').reduce((n,l)=>n+l.intensity,0),exposure:renderer.toneMappingExposure,fog:scene.fog.far})),editorLighting,'Editor and playtest lighting must match');
  assert.equal(await frame.evaluate(()=>ang===localAvatar.ang),true);
  await frame.evaluate(()=>NET.ws.addEventListener('message',e=>{const p=JSON.parse(e.data);if(p.t==='teamPlayer')window.presentationPlayer=p}));
  if(scripted)await frame.waitForFunction(()=>scriptVar(guiLayerMap,'PresentationServer')==='yes'&&scriptVar(guiLayerMap,'PresentationClient')==='yes');

  await frame.evaluate(()=>{keys.KeyD=true});
  try{await frame.waitForFunction(()=>animState==='Running'&&Math.abs(ang.LeftLeg)>.2&&Math.abs(rig.LeftLeg.rotation.z-ang.LeftLeg)<.001);}finally{await frame.evaluate(()=>{keys.KeyD=false})}
  await frame.waitForFunction(()=>player.onGround);
  await frame.evaluate(()=>{keys.Space=true});
  try{await frame.waitForFunction(()=>animState==='Jumping'&&rig.RightArm.rotation.z>1);}finally{await frame.evaluate(()=>{keys.Space=false})}
  await frame.waitForFunction(()=>presentationPlayer?.vel[1]>1);
  await frame.waitForFunction(()=>animState==='Freefall'&&rig.RightArm.rotation.z>1);
  await frame.waitForFunction(()=>player.onGround);
  await frame.evaluate(()=>{cam.zoomTarget=.5});await frame.waitForFunction(()=>firstPerson&&!rig.Head.visible);
  await frame.evaluate(()=>{cam.zoomTarget=12.5});await frame.waitForFunction(()=>!firstPerson&&rig.Head.visible);
  await frame.evaluate(()=>setAvatarColors(localAvatar,{...myColors,Head:'#b52645'}));
  await frame.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await frame.evaluate(()=>rig.Head.children[0].material.color.getHexString()),'b52645','A late appearance update must survive rig rendering');

  const initialScale=await frame.evaluate(()=>PART_MESHES.get('BrickB').scale.toArray());
  await frame.evaluate(()=>startCodeScript({name:'Local recolor',class:'LocalScript',code:'workspace:FindFirstChild("BrickB").Color="#c07030"'},guiLayerMap));
  await frame.waitForFunction(()=>PART_INFO.get('BrickB').color===0xc07030);
  assert.deepEqual(await frame.evaluate(()=>PART_MESHES.get('BrickB').scale.toArray()),initialScale,'Changing Color must not rescale geometry');
  assert.equal(await frame.evaluate(()=>[].concat(PART_MESHES.get('BrickB').material).filter(m=>m.map).every(m=>m.color.getHex()===0xffffff)),true);
  if(scripted){
   await frame.evaluate(()=>TriancleTeamRuntime.remote('PresentationColor',{color:'#30a060'}));await frame.waitForFunction(()=>PART_INFO.get('BrickA').color===0x30a060);
   const first=await frame.evaluate(()=>captureMaterials().BrickA);assert.notDeepEqual(first.mats.map(m=>m.texture),before.BrickA.mats.map(m=>m.texture));
   const textureIds=await frame.evaluate(()=>[].concat(PART_MESHES.get('BrickA').material).map(m=>m.map?.uuid));
   const copiedTexture=await frame.evaluate(()=>{window.presentationClone=cloneRuntimePart('BrickA',0,10,0);return[].concat(PART_MESHES.get(presentationClone).material).map(m=>m.map?.image?.toDataURL?.())});
   await frame.evaluate(()=>TriancleTeamRuntime.remote('PresentationColor',{color:'#d08020'}));await frame.waitForFunction(()=>PART_INFO.get('BrickA').color===0xd08020);
   assert.deepEqual(await frame.evaluate(()=>[].concat(PART_MESHES.get('BrickA').material).map(m=>m.map?.uuid)),textureIds,'Repeated recolors reuse the owned textures');
   assert.deepEqual(await frame.evaluate(()=>[].concat(PART_MESHES.get(presentationClone).material).map(m=>m.map?.image?.toDataURL?.())),copiedTexture,'Recoloring the original must not change its clone');
   assert.equal(await frame.evaluate(()=>[].concat(PART_MESHES.get('BrickA').material).filter(m=>m.map).every(m=>m.color.getHex()===0xffffff)),true);
  }
  await frame.evaluate(()=>{setPartTransparency('Glass',0);setRuntimePartMaterial('Glass','Plastic')});
  assert.equal(await frame.evaluate(()=>PART_MESHES.get('Glass').material.opacity),1);
  await frame.evaluate(()=>setRuntimePartMaterial('Glass','Glass'));
  assert.equal(await frame.evaluate(()=>PART_MESHES.get('Glass').material.opacity),.55);
  await page.evaluate(()=>StudioEditor.stopPlay());
 }
 console.log('Playtest presentation checks passed with/without scripts: connection preserves materials, matching lighting, walk/jump/fall animation, first-person visibility, appearance updates and textured recolors.');
};
if(require.main===module){process.env.TRIANCLE_PRESENTATION_ONLY='1';require('./team-create-browser.cjs');}

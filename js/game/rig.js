"use strict";

/* Scriptable character assemblies over the existing meshes and clothing. Local
   overrides are cosmetic and never become server state. */
const CharacterRigs=(()=>{
 const states=new Map(),overrides=new Map(),generations=new Map();let apiSource;
 const canonical=s=>({leftarm:'LeftArm',rightarm:'RightArm',leftleg:'LeftLeg',rightleg:'RightLeg',leftshoulder:'LeftShoulder',rightshoulder:'RightShoulder',lefthip:'LeftHip',righthip:'RightHip'})[String(s).replace(/ /g,'').toLowerCase()]||String(s);
 const clone=v=>JSON.parse(JSON.stringify(v));
 const identity=(x=0,y=0,z=0)=>[x,y,z,1,0,0,0,1,0,0,0,1];
 const matrix=f=>new THREE.Matrix4().set(f[3],f[4],f[5],f[0],f[6],f[7],f[8],f[1],f[9],f[10],f[11],f[2],0,0,0,1);
 const frame=m=>{const e=m.elements;return[e[12],e[13],e[14],e[0],e[4],e[8],e[1],e[5],e[9],e[2],e[6],e[10]]};
 const avatar=user=>user===scriptingUserId()?localAvatar:[...players.values()].find(p=>p.userId===user)?.avatar;
 function nodes(user){const base=states.get(user);if(!base)return null;const out={...base.nodes};for(const [id,patch]of Object.entries(overrides.get(user)||{})){if(patch===null)delete out[id];else out[id]={...out[id],...patch}}return out;}
 function poses(user,animate=false){
  const all=nodes(user);if(!all)return new Map();const out=new Map(),solved=new Set(['HumanoidRootPart']),av=avatar(user);
  for(const [id,n]of Object.entries(all))if(n.ClassName==='Part')out.set(id,matrix(n.CFrame));
  for(let i=0;i<Object.keys(all).length;i++){let changed=false;for(const n of Object.values(all)){
   if(!n.Enabled||!solved.has(n.Part0)||solved.has(n.Part1)||!out.has(n.Part1))continue;
   const animation=new THREE.Matrix4();if(animate&&n.ClassName==='Motor6D'&&av?.ang?.[n.Part1]!=null)animation.makeRotationZ(av.ang[n.Part1]);
   out.set(n.Part1,out.get(n.Part0).clone().multiply(matrix(n.C0)).multiply(animation).multiply(matrix(n.ClassName==='Motor6D'?n.Transform:identity())).multiply(matrix(n.C1).invert()));solved.add(n.Part1);changed=true;
  }if(!changed)break}return out;
 }
 function children(all,id,recursive){const out=[],queue=[id],seen=new Set();while(queue.length){const parent=queue.pop();if(seen.has(parent))continue;seen.add(parent);for(const [name,n]of Object.entries(all))if(n.Parent===parent){out.push(name);if(recursive)queue.push(name)}}return out;}
 function update(data){for(const [user,state]of Object.entries(data||{})){
  const previous=states.get(user);if(previous&&previous.generation!==state.generation)overrides.delete(user);
  states.set(user,state);
  if(generations.get(user)!==state.generation){generations.set(user,state.generation);if(user===scriptingUserId()){codePush('characterAdded',user);window.dispatchEvent(new CustomEvent('triancle-character-added',{detail:{userId:user,generation:state.generation}}));}}
 }for(const user of states.keys())if(!Object.hasOwn(data||{},user)){states.delete(user);overrides.delete(user);generations.delete(user)}}
 function action(kind,user,id,prop,value,part1){
  user=String(user||scriptingUserId());id=canonical(id);const all=nodes(user),n=all?.[id];
  if(kind==='rigGet'){
   let v=null;if(n){if(id==='Character'&&prop==='Generation')v=states.get(user).generation;
    else if(prop==='Children'||prop==='Descendants')v=children(all,id,prop==='Descendants');
    else if(prop==='CFrame'&&n.ClassName==='Part'){const av=avatar(user),pose=poses(user).get(id);if(av&&pose){av.group.updateMatrixWorld(true);v=frame(av.group.matrixWorld.clone().multiply(pose));}}
    else if(prop==='Active')v=!!n.Enabled&&!!all[n.Part0]&&!!all[n.Part1];
    else if(id==='Humanoid'&&user===scriptingUserId()&&['Health','MaxHealth','WalkSpeed','JumpPower'].includes(prop))v=({Health:player.health,MaxHealth:player.maxHealth,WalkSpeed:CFG.WALK_SPEED,JumpPower:CFG.JUMP_POWER})[prop];
    else v=n[prop]??null;
   }return JSON.stringify(v);
  }
  // A LocalScript can pose its own character; it cannot edit another user's rig.
  if(user!==scriptingUserId()||!all)return false;
  let patches=overrides.get(user);if(!patches){patches={};overrides.set(user,patches)}
  if(kind==='rigDestroy'){if(!n||['Character','Humanoid','HumanoidRootPart'].includes(id))return false;for(const child of children(all,id,true))patches[child]=null;patches[id]=null;return true;}
  if(kind==='rigCreate'){
   const cls=id,name=prop,a=canonical(value),b=canonical(part1);
   if(!['Motor6D','Weld','WeldConstraint'].includes(cls)||!name||all[name]||Object.keys(all).length>=128||a===b||all[a]?.ClassName!=='Part'||all[b]?.ClassName!=='Part')return false;
   const pose=poses(user),offset=frame(pose.get(a).clone().invert().multiply(pose.get(b)));
   patches[name]={Name:name,ClassName:cls,Parent:a,Part0:a,Part1:b,C0:cls==='WeldConstraint'?offset:identity(),C1:identity(),Transform:identity(),Enabled:true};return true;
  }
  if(kind==='rigPart'){
   let size,pose;try{size=JSON.parse(prop);pose=JSON.parse(value)}catch(_){return false}
   if(!id||all[id]||Object.keys(all).length>=128||!Array.isArray(size)||size.length!==3||!size.every(x=>Number.isFinite(x)&&x>.01&&x<=100)||!Array.isArray(pose)||pose.length!==12||!pose.every(Number.isFinite))return false;
   patches[id]={Name:id,ClassName:'Part',Parent:'Character',Size:size,CFrame:pose,Color:'#a3a2a5',Transparency:0,CanCollide:false};return true;
  }
  if(kind!=='rigSet'||!n)return false;let v;try{v=JSON.parse(value)}catch(_){return false}
  const isFrame=v=>Array.isArray(v)&&v.length===12&&v.every(Number.isFinite);
  let valid=false;
  if(prop==='Name')valid=typeof v==='string'&&v.length>0&&v.length<=80;
  else if(['C0','C1'].includes(prop))valid=['Motor6D','Weld'].includes(n.ClassName)&&isFrame(v);
  else if(prop==='Transform')valid=n.ClassName==='Motor6D'&&isFrame(v);
  else if(prop==='Enabled')valid=['Motor6D','Weld','WeldConstraint'].includes(n.ClassName)&&typeof v==='boolean';
  else if(prop==='Color')valid=n.ClassName==='Part'&&/^#[a-f0-9]{6}$/i.test(v);
  else if(prop==='Transparency')valid=n.ClassName==='Part'&&Number.isFinite(v)&&v>=0&&v<=1;
  else if(prop==='Size')valid=n.ClassName==='Part'&&Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&x>.01&&x<=100);
  else if(['Part0','Part1'].includes(prop))valid=!v||all[canonical(v)]?.ClassName==='Part'&&canonical(v)!==n[prop==='Part0'?'Part1':'Part0'];
  else if(prop==='Parent')valid=!!all[v]&&v!==id&&!children(all,id,true).includes(v);
  else if(prop==='AutoRotate')valid=id==='Humanoid'&&typeof v==='boolean';
  if(!valid)return false;
  if(['Part0','Part1'].includes(prop)){
   v=v?canonical(v):'';if(n.ClassName==='WeldConstraint'&&all[prop==='Part0'?v:n.Part0]&&all[prop==='Part1'?v:n.Part1]){
    const pose=poses(user),a=pose.get(prop==='Part0'?v:n.Part0),b=pose.get(prop==='Part1'?v:n.Part1);
    if(!a||!b)return false;patches[id]={...patches[id],C0:frame(a.clone().invert().multiply(b)),C1:identity()};
   }
  }
  patches[id]={...patches[id],[prop]:v};return true;
 }
 // Geometry centers are offsets in each original pivot's local coordinates.
 const centers={Torso:[0,3,0],Head:[0,4.5,0],LeftArm:[0,-.55,-.475],RightArm:[0,-.55,.475],LeftLeg:[0,-1,-.5],RightLeg:[0,-1,.5]};
 const sizes={Torso:[1,2,2],Head:[1.1,1.1,1.1],LeftArm:[1,2.1,.95],RightArm:[1,2.1,.95],LeftLeg:[1,2,1],RightLeg:[1,2,1]};
 function render(){for(const user of states.keys()){
  const av=avatar(user);if(!av)continue;const all=nodes(user),pose=poses(user,true);
  if(all.Humanoid?.AutoRotate===false&&Number.isFinite(av.authoritativeFacing))av.group.rotation.y=av.authoritativeFacing;
  for(const [name,n]of Object.entries(all))if(n.ClassName==='Part'&&name!=='HumanoidRootPart'&&!av.rig[name]){
   const pivot=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:n.Color||'#a3a2a5'}));mesh.castShadow=true;pivot.add(mesh);pivot.userData.rigExtra=true;av.group.add(pivot);av.rig[name]=pivot;
  }
  for(const [name,pivot]of Object.entries(av.rig)){
   const n=all[name];pivot.visible=!!n;if(!n){if(pivot.userData.rigExtra){pivot.parent?.remove(pivot);pivot.children[0].geometry.dispose();pivot.children[0].material.dispose();delete av.rig[name];}continue;}if(!pose.has(name))continue;
   const size=n.Size,base=sizes[name]||[1,1,1],c=centers[name]||[0,0,0],m=pose.get(name).clone().scale(new THREE.Vector3(size[0]/base[0],size[1]/base[1],size[2]/base[2])).multiply(new THREE.Matrix4().makeTranslation(-c[0],-c[1],-c[2]));
   m.decompose(pivot.position,pivot.quaternion,pivot.scale);
   const mesh=pivot.children[0];if(mesh?.material){mesh.material.userData.rigBaseColor??=mesh.material.color.getHex();mesh.material.color.set(n.Color??mesh.material.userData.rigBaseColor);mesh.material.opacity=1-n.Transparency;mesh.material.transparent=n.Transparency>0;}
  }
 }}
 function find(user,parent,name,recursive,byClass){const all=nodes(user);if(!all)return '';const normalize=s=>String(s).replace(/ /g,'').toLowerCase();return children(all,parent,recursive).find(id=>normalize(all[id][byClass?'ClassName':'Name'])===normalize(name))||'';}
 function create(user,cls,parent){if(user!==scriptingUserId())return '';const all=nodes(user);if(!all?.[parent]||Object.keys(all).length>=128||!['Part','Folder','Model','Motor6D','Weld','WeldConstraint'].includes(cls))return '';let id=cls,i=1;while(all[id])id=cls+(++i);let patches=overrides.get(user);if(!patches){patches={};overrides.set(user,patches)}patches[id]={Name:id,ClassName:cls,Parent:parent};if(cls==='Part')Object.assign(patches[id],{Size:[1,1,1],CFrame:JointObjects.identity(),Color:'#a3a2a5',Transparency:0});else if(JointObjects.classes.includes(cls))Object.assign(patches[id],JointObjects.defaults(cls),{C0:JointObjects.identity(),C1:JointObjects.identity(),Transform:JointObjects.identity()});return id;}
 function jointTransform(a){const n=v=>(Number(v)||0)*Math.PI/180,m=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(n(a.rx),n(a.ry),n(a.rz),'XYZ'));m.setPosition(Number(a.x)||0,Number(a.y)||0,Number(a.z)||0);return action('rigSet','',a.joint,'Transform',JSON.stringify(frame(m)));}
 return{update,action,render,create,find,jointTransform,source:()=>apiSource||(apiSource=fetch('js/game/rig-api.lua?v=services1').then(r=>{if(!r.ok)throw Error('Rig API unavailable');return r.text()})),snapshot:user=>clone(nodes(user)),players:()=>[...states.keys()]};
})();

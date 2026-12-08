"use strict";

/* Replicated scene instances. LocalScript changes stay in this renderer; only
   the native server can change the authoritative scene and assemblies. */
const WorldObjectRuntime=(()=>{
 let nodes={},local={},assembly=new JointObjects.Assembly();const extras=new Map();
 const merged=()=>{const out={...nodes};for(const[id,patch]of Object.entries(local)){if(patch===null)delete out[id];else out[id]={...out[id],...patch}}return out;};
 function children(all,id,recursive){const out=[],queue=[id],seen=new Set();while(queue.length){const parent=queue.pop();if(seen.has(parent))continue;seen.add(parent);for(const[k,n]of Object.entries(all))if(n.Parent===parent){out.push(k);if(recursive)queue.push(k)}}return out;}
 function find(parent,name,recursive,byClass){const all=merged(),normalize=s=>String(s).replace(/ /g,'').toLowerCase();return children(all,parent,recursive).find(id=>normalize(all[id][byClass?'ClassName':'Name'])===normalize(name))||'';}
 function update(value){nodes=value?.nodes||{};}
 function create(cls,parent){if(![...JointObjects.classes,'Part','Folder','Model'].includes(cls))return '';const all=merged();if(!all[parent])return '';const id=crypto.randomUUID(),n={Name:cls,ClassName:cls,Parent:parent};if(JointObjects.classes.includes(cls))Object.assign(n,JointObjects.defaults(cls));if(cls==='Part')Object.assign(n,{CFrame:JointObjects.identity(),Size:[1,1,1],Color:'#a3a2a5',Transparency:0,Anchored:true,CanCollide:true});local[id]=n;return id;}
 function action(kind,id,key,raw){
  if(kind==='rigGet'&&id==='Character'&&key==='Generation')return '1';
  const all=merged(),n=all[id];
  if(kind==='rigGet'){let value=null;if(n){if(key==='Children'||key==='Descendants')value=children(all,id,key==='Descendants');else if(key==='_offset'||key==='_offsetParts')value=null;else value=n[key]??null;}return JSON.stringify(value);}
  if(!n)return false;
  if(kind==='rigDestroy'){if(InstanceTree.roots.includes(id))return false;for(const child of children(all,id,true))local[child]=null;local[id]=null;return true;}
  if(kind!=='rigSet')return false;let v;try{v=JSON.parse(raw)}catch(_){return false}
  let valid=false;
  if(id==='lighting'){const checked=SceneLighting.value(key,v);if(checked===undefined)return false;local[id]={...local[id],[key]:checked};return true;}
  if(key==='Name')valid=!InstanceTree.roots.includes(id)&&typeof v==='string'&&v.length>0&&v.length<=80;
  else if(key==='Parent')valid=!InstanceTree.roots.includes(id)&&!!all[v]&&v!==id&&!children(all,id,true).includes(v);
  else if(['Part0','Part1'].includes(key))valid=JointObjects.classes.includes(n.ClassName)&&(!v||all[v]?.ClassName==='Part'&&v!==n[key==='Part0'?'Part1':'Part0']);
  else if(key==='Enabled')valid=JointObjects.classes.includes(n.ClassName)&&typeof v==='boolean';
  else if(['C0','C1'].includes(key))valid=['Motor6D','Weld'].includes(n.ClassName)&&JointObjects.valid(v);
  else if(key==='Transform')valid=n.ClassName==='Motor6D'&&JointObjects.valid(v);
  else if(key==='CFrame')valid=n.ClassName==='Part'&&JointObjects.valid(v);
  else if(key==='Size')valid=n.ClassName==='Part'&&Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&x>.01&&x<=1000);
  else if(['Anchored','CanCollide'].includes(key))valid=n.ClassName==='Part'&&typeof v==='boolean';
  else if(key==='Color')valid=n.ClassName==='Part'&&/^#[a-f0-9]{6}$/i.test(v);
  else if(key==='Transparency')valid=n.ClassName==='Part'&&Number.isFinite(v)&&v>=0&&v<=1;
  if(!valid)return false;local[id]={...local[id],[key]:v??''};if(['Part0','Part1','Enabled'].includes(key))local[id]._offset=null;return true;
 }
 function render(){
  if(nodes.lighting)applyRuntimeLighting(merged().lighting);
  if(!Object.keys(local).some(id=>id!=="lighting"))return;
  const all=merged(),map={parts:[],workspaceScripts:[]};
  for(const[id,n]of Object.entries(all))if(n.ClassName==='Part')map.parts.push([...n.Size,...n.CFrame.slice(0,3),n.CFrame.slice(3),parseInt(String(n.Color).slice(1),16)||0xa3a2a5,n.Transparency,n.CanCollide?1:0,1,'Plastic','Smooth',n.Name,n.Anchored?1:0,'',id]);else if(JointObjects.classes.includes(n.ClassName))map.workspaceScripts.push({id,class:n.ClassName,name:n.Name,props:{...n}});
  assembly.solve(map);
  for(const node of map.workspaceScripts)if(local[node.id]&&node.class==='WeldConstraint')local[node.id]={...local[node.id],_offset:node.props._offset,_offsetParts:node.props._offsetParts};
  const affected=new Set();for(const group of assembly.groups)if(group.some(id=>local[id]))for(const id of group)affected.add(id);
  for(const row of map.parts){const id=row[16],n=all[id],base=nodes[id],name=base?.Name;let mesh=PART_MESHES.get(name)||extras.get(id);
   if(!mesh&&!base){mesh=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:n.Color}));mesh.castShadow=true;scene.add(mesh);extras.set(id,mesh);}
   if(!mesh)continue;
   if(affected.has(id)){
    mesh.position.fromArray(row.slice(3,6));const f=JointObjects.rowFrame(row),m=new THREE.Matrix4().set(f[3],f[4],f[5],0,f[6],f[7],f[8],0,f[9],f[10],f[11],0,0,0,0,1);mesh.quaternion.setFromRotationMatrix(m);
    const info=base&&PART_INFO.get(name);
    if(info)mesh.scale.set(...n.Size.map((size,i)=>info.scale0[i]*size/info.base[i]));else mesh.scale.fromArray(n.Size);
    mesh.visible=n.Transparency<1;
    if(base&&name){if(n.Color)setPartColour(name,n.Color);setPartTransparency(name,n.Transparency);}
    else for(const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material]){if(n.Color)mat.color.set(n.Color);mat.opacity=1-n.Transparency;mat.transparent=n.Transparency>0;}
   }
   if(local[id])local[id]={...local[id],CFrame:JointObjects.rowFrame(row)};
  }
  for(const[id,n]of Object.entries(nodes))if(n.ClassName==='Part'&&local[id]===null){const mesh=PART_MESHES.get(n.Name);if(mesh)mesh.visible=false;}
  for(const[id,mesh]of extras)if(!all[id]){mesh.parent?.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();extras.delete(id);}
 }
 function createJoint(cls,name,a,b){const id=create(cls,'workspace');if(!id)return false;return action('rigSet',id,'Name',JSON.stringify(name))&&action('rigSet',id,'Part0',JSON.stringify(a))&&action('rigSet',id,'Part1',JSON.stringify(b))?id:false;}
 return{update,action,create,createJoint,find,render,snapshot:()=>JSON.parse(JSON.stringify(merged()))};
})();

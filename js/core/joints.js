"use strict";

/* Scene joints use stable object IDs. The same frame convention is used by the
   editor, the native assembly solver and the Luau CFrame API. */
const JointObjects=(()=>{
 const classes=["WeldConstraint","Weld","Motor6D"];
 const identity=(x=0,y=0,z=0)=>[x,y,z,1,0,0,0,1,0,0,0,1];
 function multiply(a,b){const c=identity();for(let i=0;i<3;i++){c[i]=a[i];for(let k=0;k<3;k++)c[i]+=a[3+i*3+k]*b[k];for(let j=0;j<3;j++){c[3+i*3+j]=0;for(let k=0;k<3;k++)c[3+i*3+j]+=a[3+i*3+k]*b[3+k*3+j]}}return c;}
 function inverse(a){const b=identity();for(let i=0;i<3;i++){for(let j=0;j<3;j++)b[3+i*3+j]=a[3+j*3+i];b[i]=0;for(let j=0;j<3;j++)b[i]-=b[3+i*3+j]*a[j]}return b;}
 function valid(f){if(!Array.isArray(f)||f.length!==12||!f.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6))return false;for(let i=0;i<3;i++)for(let j=0;j<3;j++){let dot=0;for(let k=0;k<3;k++)dot+=f[3+i*3+k]*f[3+j*3+k];if(Math.abs(dot-(i===j?1:0))>.01)return false}return f[3]*(f[7]*f[11]-f[8]*f[10])-f[4]*(f[6]*f[11]-f[8]*f[9])+f[5]*(f[6]*f[10]-f[7]*f[9])>.99;}
 function euler(x=0,y=0,z=0,rx=0,ry=0,rz=0){const d=Math.PI/180,sx=Math.sin(rx*d),cx=Math.cos(rx*d),sy=Math.sin(ry*d),cy=Math.cos(ry*d),sz=Math.sin(rz*d),cz=Math.cos(rz*d);return[x,y,z,cy*cz,-cy*sz,sy,cx*sz+sx*sy*cz,cx*cz-sx*sy*sz,-sx*cy,sx*sz-cx*sy*cz,sx*cz+cx*sy*sz,cx*cy];}
 function components(f){const ry=Math.asin(Math.max(-1,Math.min(1,f[5]))),regular=Math.abs(f[5])<.9999999,rx=regular?Math.atan2(-f[8],f[11]):Math.atan2(f[10],f[7]),rz=regular?Math.atan2(-f[4],f[3]):0;return[f[0],f[1],f[2],rx*180/Math.PI,ry*180/Math.PI,rz*180/Math.PI];}
 const rowFrame=r=>[...r.slice(3,6),...(r[6]||identity().slice(3))];
 function writeFrame(r,f){for(let i=0;i<3;i++)r[i+3]=f[i];r[6]=f.slice(3);}
 const same=(a,b)=>a&&b&&a.every((v,i)=>Math.abs(v-b[i])<1e-8);
 const defaults=cls=>({...{Part0:"",Part1:"",Enabled:true},...(cls!=="WeldConstraint"?{C0:identity(),C1:identity()}:{}),...(cls==="Motor6D"?{Transform:identity()}: {})});
 function setProperty(map,node,key,value){
  if(!classes.includes(node.class))return false;const p=node.props;
  if(key==="Part0"||key==="Part1"){
   const g=InstanceTree.read(map),id=value?g.resolve(value):"";if(value&&g.entries.get(id)?.kind!=="part"||id&&id===p[key==="Part0"?"Part1":"Part0"])return false;
   p[key]=id||"";delete p._offset;delete p._offsetParts;
   if(node.class==="WeldConstraint"&&p.Part0&&p.Part1){p._offset=multiply(inverse(rowFrame(g.entries.get(p.Part0).data)),rowFrame(g.entries.get(p.Part1).data));p._offsetParts=[p.Part0,p.Part1];}return true;
  }
  if(key==="Enabled"){const enabled=value===true||value==="true"||value===1;if(enabled&&!p.Enabled)delete p._offset;p.Enabled=enabled;return true;}
  if(["C0","C1","Transform"].includes(key)&&Object.hasOwn(p,key)&&valid(value)){p[key]=value.slice();return true;}return false;
 }
 class Assembly {
  constructor(){this.previous=new Map();this.active=new Set();this.roots=new Map();this.groups=[];}
  solve(map){
   const g=InstanceTree.read(map),parts=new Map([...g.entries].filter(([,e])=>e.kind==="part")),frames=new Map([...parts].map(([id,e])=>[id,rowFrame(e.data)])),links=new Map(),edges=[];
   this.active.clear();this.roots.clear();this.groups=[];
   for(const e of g.entries.values())if(classes.includes(e.data.class)){
    const p=e.data.props||(e.data.props=defaults(e.data.class));if(p.Enabled===false)continue;
    const a=parts.has(p.Part0)?p.Part0:g.resolve(p.Part0),b=parts.has(p.Part1)?p.Part1:g.resolve(p.Part1);
    if(!a||!b||a===b||!parts.has(a)||!parts.has(b))continue;
    if(e.data.class==="WeldConstraint"&&(!valid(p._offset)||!p._offsetParts||p._offsetParts[0]!==a||p._offsetParts[1]!==b)){p._offset=multiply(inverse(frames.get(a)),frames.get(b));p._offsetParts=[a,b];}
    const t=e.data.class==="WeldConstraint"?p._offset:multiply(multiply(valid(p.C0)?p.C0:identity(),e.data.class==="Motor6D"&&valid(p.Transform)?p.Transform:identity()),inverse(valid(p.C1)?p.C1:identity()));
    const edge={id:e.id,a,b,t};edges.push(edge);for(const id of[a,b]){if(!links.has(id))links.set(id,[]);links.get(id).push(edge);}
   }
   const seen=new Set();
   for(const start of parts.keys()){
    if(seen.has(start))continue;const group=[],queue=[start];seen.add(start);
    while(queue.length){const id=queue.shift();group.push(id);for(const edge of links.get(id)||[]){const to=edge.a===id?edge.b:edge.a;if(!seen.has(to)){seen.add(to);queue.push(to)}}}
    const changed=group.find(id=>this.previous.has(id)&&!same(frames.get(id),this.previous.get(id)));
    if(changed){const delta=multiply(frames.get(changed),inverse(this.previous.get(changed)));for(const id of group)if(id!==changed&&this.previous.has(id)&&same(frames.get(id),this.previous.get(id)))frames.set(id,multiply(delta,frames.get(id)));}
    const anchored=group.filter(id=>parts.get(id).data[14]!==0&&parts.get(id).data[14]!==false),incoming=new Set(edges.filter(e=>group.includes(e.a)).map(e=>e.b));
    const root=anchored[0]||group.find(id=>!incoming.has(id))||group[0],visited=new Set(anchored.length?anchored:[root]),walk=[...visited];
    while(walk.length){const id=walk.shift();for(const edge of links.get(id)||[]){const to=edge.a===id?edge.b:edge.a;if(visited.has(to))continue;frames.set(to,multiply(frames.get(id),edge.a===id?edge.t:inverse(edge.t)));visited.add(to);walk.push(to);this.active.add(edge.id);}}
    for(const id of group)this.roots.set(id,root);this.groups.push(group);
   }
   const changed=[];for(const[id,e]of parts){const f=frames.get(id);if(!same(rowFrame(e.data),f)){writeFrame(e.data,f);changed.push(id)}}this.previous=new Map(frames);return changed;
  }
 }
 return{classes,identity,multiply,inverse,valid,euler,components,rowFrame,writeFrame,defaults,setProperty,Assembly};
})();
if(typeof module!=="undefined")module.exports=JointObjects;

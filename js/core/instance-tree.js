"use strict";

/* A shared hierarchy over the legacy map arrays. IDs, not class whitelists,
   determine parenting. Older maps need no migration or destructive conversion. */
const InstanceTree = (() => {
  const roots = ["workspace", "starterGui", "replicatedStorage", "serverScriptService", "lighting"];
  const nodeLists = {gui:"starterGui",workspaceScripts:"workspace",replicatedStorage:"replicatedStorage"};
  const visual = new Set(["ScreenGui","Frame","ScrollingFrame","TextLabel","TextButton","TextBox","ImageLabel","ImageButton"]);
  const modifiers = new Set(["UICorner","UIStroke","UIGradient","UIAspectRatioConstraint","UIScale","UIPadding","UIListLayout","UIGridLayout"]);
  const clone = v => JSON.parse(JSON.stringify(v));
  function read(map) {
    const entries = new Map(), partNames = new Map(); let order=0, legacyNode=0;
    function add(id,kind,data,parent,service){if(!id||entries.has(id))return;entries.set(id,{id,kind,data,parent,service,order:order++});}
    (map.parts||[]).forEach((row,i)=>{const id=row[16]||"legacy-part-"+i,fallback=i===0?"Baseplate":i===1?"SpawnLocation":"Part";partNames.set(row[13]||fallback,id);add(id,"part",row,row[15]||"workspace","workspace");entries.get(id).fallbackName=fallback;});
    for(const c of map.containers||[])add(c.id,"container",c,c.parent||"workspace","workspace");
    function walk(list,parent,service){for(const node of list||[]){const id=node.id||"legacy-node-"+service+"-"+(++legacyNode);add(id,"node",node,roots.includes(parent)&&node.parentPart&&partNames.get(node.parentPart)||parent,service);walk(node.children,id,service);}}
    for(const [key,service] of Object.entries(nodeLists))walk(map[key],service,service);
    for(const [key,kind] of [["lights","light"],["prompts","prompt"]])for(const data of map[key]||[])add(data.id,kind,data,partNames.get(data.part)||"workspace","workspace");
    for(const e of entries.values())if(Object.hasOwn(map.hierarchy||{},e.id))e.parent=map.hierarchy[e.id];
    // Keep malformed old references/cycles from hiding objects or looping.
    for(const e of entries.values()){
      let id=e.parent;const seen=new Set([e.id]);
      while(entries.has(id)&&!seen.has(id)){seen.add(id);id=entries.get(id).parent;}
      if(seen.has(id)||(!entries.has(e.parent)&&!roots.includes(e.parent)))e.parent=e.service;
    }
    const children=new Map();for(const e of entries.values()){if(!children.has(e.parent))children.set(e.parent,[]);children.get(e.parent).push(e);}
    function descendants(id){const out=[];for(const e of children.get(id)||[]){out.push(e);out.push(...descendants(e.id));}return out;}
    function service(id){const seen=new Set();while(entries.has(id)&&!seen.has(id)){seen.add(id);id=entries.get(id).parent;}return roots.includes(id)?id:"workspace";}
    function part(id){while(entries.has(id)){const e=entries.get(id);if(e.kind==="part")return e;id=e.parent;}return null;}
    function resolve(value){const s=String(value??"");if(roots.includes(s))return s;const root=roots.find(r=>r.toLowerCase()===s.toLowerCase()||r==="starterGui"&&s.toLowerCase()==="startergui");if(root)return root;return entries.has(s)?s:[...entries.values()].find(e=>name(e).toLowerCase()===s.toLowerCase())?.id||null;}
    return {entries,children,descendants,service,part,resolve};
  }
  function name(e){return e.kind==="part"?String(e.data[13]||e.fallbackName||"Part"):String(e.data.name||e.data.class||"Object");}
  function classOf(e){return e.kind==="part"?"Part":e.kind==="prompt"?"ProximityPrompt":e.data.class;}
  function commit(map,g){
    map.hierarchy=Object.create(null);map.gui=[];map.workspaceScripts=[];map.replicatedStorage=[];map.parts=[];map.containers=[];map.lights=[];map.prompts=[];
    for(const e of g.entries.values()){
      map.hierarchy[e.id]=e.parent;
      if(e.kind==="part"){e.data[13]=name(e);e.data[15]=e.parent==="workspace"?"":e.parent;e.data[16]=e.id;map.parts.push(e.data);}
      else if(e.kind==="container"){e.data.parent=e.parent==="workspace"?"":e.parent;map.containers.push(e.data);}
      else if(e.kind==="node"){e.data.id=e.id;e.data.children=[];}
      else{const part=g.part(e.parent);e.data.part=part?name(part):"";map[e.kind==="light"?"lights":"prompts"].push(e.data);}
    }
    for(const e of g.entries.values())if(e.kind==="node"){
      const parent=g.entries.get(e.parent),part=g.part(e.parent);
      if(part)e.data.parentPart=name(part);else delete e.data.parentPart;
      if(parent?.kind==="node")parent.data.children.push(e.data);
      else map[g.service(e.id)==="starterGui"?"gui":g.service(e.id)==="replicatedStorage"?"replicatedStorage":"workspaceScripts"].push(e.data);
    }
    return map;
  }
  function reparent(map,id,parent){
    const g=read(map);if(!g.entries.has(id)||(!roots.includes(parent)&&!g.entries.has(parent))||id===parent||g.descendants(id).some(e=>e.id===parent))return false;
    g.entries.get(id).parent=parent;
    // Rebuild ancestor lookup after moving (children lists are only needed for
    // cycle checks above; commit derives physical children from parent IDs).
    commit(map,g);return true;
  }
  function remove(map,ids){const g=read(map),removed=new Set(ids);for(const id of ids)for(const e of g.descendants(id))removed.add(e.id);for(const id of removed)g.entries.delete(id);for(const e of g.entries.values())if(["WeldConstraint","Weld","Motor6D"].includes(e.data.class))for(const key of["Part0","Part1"])if(removed.has(e.data.props?.[key])){e.data.props[key]="";delete e.data.props._offset;delete e.data.props._offsetParts;}commit(map,g);return removed;}
  function capture(map,id){const g=read(map),root=g.entries.get(id);return root?{root:id,entries:[root,...g.descendants(id)].map(e=>({...e,data:clone(e.data)}))}:null;}
  function captureMany(map,ids){
    const g=read(map),roots=ids.filter(id=>g.entries.has(id)&&!ids.some(other=>other!==id&&g.descendants(other).some(e=>e.id===id))),entries=[];
    for(const id of roots)entries.push(g.entries.get(id),...g.descendants(id));return {roots,root:roots[0],entries:entries.map(e=>({...e,data:clone(e.data)}))};
  }
  function pasteMany(map,payload,parent){
    const g=read(map),roots=payload.roots||[payload.root],ids=new Map(payload.entries.map(e=>[e.id,crypto.randomUUID()]));
    for(const original of payload.entries){const e={...original,id:ids.get(original.id),data:clone(original.data),parent:roots.includes(original.id)?parent??original.parent:ids.get(original.parent)};
      if(!g.entries.has(e.parent)&&!roots.includes(e.parent)&&!InstanceTree.roots.includes(e.parent))e.parent="workspace";
      const base=name(e);let chosen=base,n=1;while([...g.entries.values()].some(other=>other.parent===e.parent&&name(other)===chosen))chosen=base+" "+(++n);
      if(e.kind==="part"){e.data[13]=chosen;e.data[16]=e.id;e.data[3]=(Number(e.data[3])||0)+3;}else{e.data.id=e.id;e.data.name=chosen;delete e.data.plugin;}
      if(e.kind==="node"&&["WeldConstraint","Weld","Motor6D"].includes(e.data.class))for(const key of["Part0","Part1"])if(ids.has(e.data.props?.[key]))e.data.props[key]=ids.get(e.data.props[key]);
      g.entries.set(e.id,e);
    }
    commit(map,g);return roots.map(id=>ids.get(id));
  }
  function paste(map,payload,parent){return pasteMany(map,payload,parent)[0];}
  function guiRoots(map){
    const g=read(map);
    function project(e){const data=e.kind==="node"?e.data:{id:e.id,name:name(e),props:{}};
      const kids=(g.children.get(e.id)||[]).flatMap(project),cls=classOf(e);
      if(modifiers.has(cls))return [{...data,children:[]},...kids];
      return [{...data,class:visual.has(cls)?cls:"Folder",props:data.props||{},children:kids}];
    }
    return (g.children.get("starterGui")||[]).flatMap(project);
  }
  function nodes(map){return [...read(map).entries.values()].filter(e=>e.kind==="node").map(e=>e.data);}
  return {read,name,classOf,commit,reparent,remove,capture,paste,captureMany,pasteMany,guiRoots,nodes,roots,visual,modifiers};
})();
if(typeof module!=="undefined")module.exports=InstanceTree;

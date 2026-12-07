"use strict";

/* Cursor input is local. Scripts send requests through authenticated remotes;
   this module never changes a part or supplies a trusted player identity. */
const GamePointer=(()=>{
 let x=0,y=0,seen=false;const ray=new THREE.Raycaster(),ndc=new THREE.Vector2();
 function current(){
  const bounds=canvas.getBoundingClientRect(),center=document.pointerLockElement===canvas||firstPerson||shiftLock;
  ndc.set(center||!seen?0:(x-bounds.left)/bounds.width*2-1,center||!seen?0:-(y-bounds.top)/bounds.height*2+1);
  camera.updateMatrixWorld(true);ray.setFromCamera(ndc,camera);return ray;
 }
 function pointerRay(){const r=current().ray;return JSON.stringify({origin:r.origin.toArray(),direction:r.direction.toArray()});}
 document.addEventListener('pointermove',e=>{if(typeof canvas!=='undefined'&&e.target===canvas){x=e.clientX;y=e.clientY;seen=true;}},true);
 document.addEventListener('pointerdown',e=>{
  if(e.button!==0||typeof inGame==='undefined'||!inGame||!player.alive||e.target!==canvas||uiOpen())return;
  x=e.clientX;y=e.clientY;seen=true;
  const cast=current(),entries=[...PART_MESHES].filter(([,mesh])=>mesh.visible);cast.far=200;for(const[,mesh]of entries)mesh.updateMatrixWorld(true);
  const hit=cast.intersectObjects(entries.map(([,mesh])=>mesh),false)[0],name=hit?entries.find(([,mesh])=>mesh===hit.object)?.[0]:'';
  const id=name?WorldObjectRuntime.find('workspace',name,true,false):'';
  const event=JSON.stringify({kind:'pointerDown',name:'*',data:{id,point:hit?hit.point.toArray():null}});
  for(const queue of CODE_QUEUES){queue.push(event);if(queue.length>200)queue.shift();}
 },true);
 return{ray:pointerRay};
})();

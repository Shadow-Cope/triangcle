"use strict";

/* Editor-only camera buddies. They never enter the map, history or save data. */
const StudioTeamMarkers = (() => {
  const markers = new Map(), palette = [0xffc857,0x71d9cb,0xfa94bc,0x9caaff,0xffa56b,0x8ed16f];
  let scene = null, camera = null;
  function color(id) { let hash=0;for(const c of id)hash=(hash*31+c.charCodeAt(0))>>>0;return palette[hash%palette.length]; }
  function make(person) {
    const root=new THREE.Group(),face=new THREE.Group();root.name="Team buddy: "+person.name;
    const ball=new THREE.Mesh(new THREE.SphereGeometry(.55,24,16),new THREE.MeshBasicMaterial({color:color(person.id)}));root.add(ball);
    for(const x of [-.18,.18]){const eye=new THREE.Mesh(new THREE.SphereGeometry(.065,10,8),new THREE.MeshBasicMaterial({color:0x242431}));eye.position.set(x,.12,.49);face.add(eye)}
    const smile=new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({length:13},(_,i)=>new THREE.Vector3(-.17+i*.0283,-.08-.1*Math.sin(i/12*Math.PI),.515))),new THREE.LineBasicMaterial({color:0x242431}));face.add(smile);root.add(face);
    const axes=new THREE.Group();
    for(const [direction,tint] of [[new THREE.Vector3(1,0,0),0xff7070],[new THREE.Vector3(0,1,0),0x85e58d],[new THREE.Vector3(0,0,1),0x75b9ff]])axes.add(new THREE.ArrowHelper(direction,new THREE.Vector3(),1.35,tint,.24,.14));
    root.add(axes);
    const canvas=document.createElement("canvas");canvas.width=512;canvas.height=80;const ctx=canvas.getContext("2d");
    ctx.fillStyle="rgba(24,24,28,.85)";ctx.fillRect(0,0,512,80);ctx.font="bold 34px Inter, sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillStyle="#fff";ctx.fillText(String(person.name||"Builder").slice(0,24),256,40);
    const tag=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),depthTest:false,transparent:true}));tag.position.y=1.8;tag.scale.set(3.6,.56,1);root.add(tag);
    root.userData.teamMarker=true;scene.add(root);
    return {root,face,axes,target:new THREE.Vector3(),rotation:new THREE.Quaternion(),seen:performance.now()};
  }
  function remove(id){const marker=markers.get(id);if(!marker)return;scene?.remove(marker.root);marker.root.traverse(o=>{o.geometry?.dispose();if(o.material){o.material.map?.dispose();o.material.dispose()}});markers.delete(id)}
  function update(people) {
    if(!scene)return;const seen=new Set();
    for(const p of people||[]){
      if(!p.position||p.position.length!==3||!p.position.every(Number.isFinite))continue;
      seen.add(p.client);let m=markers.get(p.client);const fresh=!m;if(fresh){m=make(p);markers.set(p.client,m)}
      m.target.fromArray(p.position);if(p.rotation?.length===4&&p.rotation.every(Number.isFinite))m.rotation.fromArray(p.rotation).normalize();
      if(fresh)m.root.position.copy(m.target);m.seen=performance.now();
    }
    for(const id of markers.keys())if(!seen.has(id))remove(id);
  }
  function tick(dt){for(const [id,m] of markers){if(performance.now()-m.seen>9000){remove(id);continue}m.root.position.lerp(m.target,Math.min(1,dt*12));m.axes.quaternion.slerp(m.rotation,Math.min(1,dt*12));m.face.quaternion.copy(camera.quaternion);m.root.scale.setScalar(Math.max(.8,Math.min(8,camera.position.distanceTo(m.root.position)*.025)))}}
  return {attach(s,c){scene=s;camera=c},update,tick,clear(){for(const id of markers.keys())remove(id)},positions:()=>[...markers.values()].map(m=>m.root.position.toArray())};
})();
window.StudioTeamMarkers = StudioTeamMarkers;

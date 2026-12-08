"use strict";

const SceneLighting = (() => {
  const defaults = Object.freeze({Ambient:"#77777f",OutdoorAmbient:"#dfe9ff",Brightness:2,
    ClockTime:14,GeographicLatitude:35,GlobalShadows:true,ShadowSoftness:.5,
    ExposureCompensation:0,ColorShift_Top:"#fff3dd",SkyColor:"#87b8ef",
    FogColor:"#c7d4de",FogStart:340,FogEnd:900});
  const ranges = {Brightness:[0,10,.05],ClockTime:[0,24,.05],GeographicLatitude:[-90,90,1],
    ShadowSoftness:[0,1,.01],ExposureCompensation:[-5,5,.05],FogStart:[0,100000,1],FogEnd:[1,100000,1]};
  function value(key,v) {
    if(!Object.hasOwn(defaults,key))return undefined;
    if(typeof defaults[key]==="boolean")return typeof v==="boolean"?v:undefined;
    if(ranges[key]){const n=Number(v),[min,max]=ranges[key];return Number.isFinite(n)?Math.max(min,Math.min(max,n)):undefined;}
    return typeof v==="string"&&/^#[a-f0-9]{6}$/i.test(v)?v.toLowerCase():undefined;
  }
  function normalize(settings){const out={...defaults};for(const key of Object.keys(defaults)){const v=value(key,settings?.[key]);if(v!==undefined)out[key]=v;}out.FogEnd=Math.max(out.FogStart+1,out.FogEnd);return out;}
  function apply(scene,renderer,hemi,sun,settings,sky,sunDir){
    const p=normalize(settings),angle=(p.ClockTime-6)/12*Math.PI,day=Math.max(0,Math.sin(angle));
    const direction=new THREE.Vector3(-Math.cos(angle),Math.sin(angle),Math.sin(p.GeographicLatitude*Math.PI/180)*.65).normalize();
    if(sunDir)sunDir.copy(direction);sun.position.copy(direction).multiplyScalar(330);
    sun.color.set(p.ColorShift_Top);sun.intensity=p.Brightness*.35*day;sun.castShadow=p.GlobalShadows;sun.shadow.radius=p.ShadowSoftness*5;
    hemi.color.set(p.OutdoorAmbient);hemi.groundColor.set(p.Ambient);hemi.intensity=.15+.6*day;
    renderer.toneMapping=THREE.LinearToneMapping;renderer.toneMappingExposure=Math.pow(2,p.ExposureCompensation);
    scene.fog=new THREE.Fog(p.FogColor,p.FogStart,p.FogEnd);
    const horizon=new THREE.Color(p.SkyColor).lerp(new THREE.Color("#ffffff"),.55).multiplyScalar(.035+.965*day);
    const zenith=new THREE.Color(p.SkyColor).multiplyScalar(.02+.7*day);
    if(sky?.material.uniforms?.horizon){sky.material.uniforms.horizon.value.copy(horizon);sky.material.uniforms.zenith.value.copy(zenith);}
    else scene.background=horizon;
    return p;
  }
  return{defaults,ranges,value,normalize,apply};
})();
if(typeof module!=="undefined")module.exports=SceneLighting;

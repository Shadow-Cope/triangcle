"use strict";

// Prediction uses the same fixed tick, substeps and collision rules as Avatar::step
// in team_runtime.rs. Only inputs cross the network; positions remain server owned.
const RuntimeMovement = (() => {
  const DT=1/30;
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  function boxes(rows){
    return rows.filter(r=>r[9]!==0&&r[9]!==false).map(r=>[0,1,2].map(j=>{
      const extent=Math.max(.025,[0,1,2].reduce((sum,k)=>sum+Math.abs(Number(r[6]?.[j*3+k])||0)*(Number(r[k])||0)/2,0));
      return [r[j+3]-extent,r[j+3]+extent];
    }));
  }
  function copy(state){return {...state,pos:state.pos.slice(),vel:state.vel.slice()}}
  function step(state,input,colliders){
    if(state.health<=0)return;
    const dt=DT/8,move=[input.mx,input.mz],norm=Math.max(1,Math.hypot(...move));
    for(let sub=0;sub<8;sub++){
      const rate=state.ground?200:move.some(n=>n!==0)?100:120;
      const speed=state.frozen?0:state.speed;
      for(const [j,axis]of [[0,0],[1,2]])state.vel[axis]+=clamp(move[j]/norm*speed-state.vel[axis],-rate*dt,rate*dt);
      if(state.ground&&input.jump&&!state.frozen){state.vel[1]=state.jumpPower;state.ground=false}
      state.vel[1]-=state.gravity*dt;
      for(const axis of [0,2,1]){
        const next=state.pos.slice();next[axis]+=state.vel[axis]*dt;
        for(const b of colliders){
          if(!(next[0]+1>b[0][0]+.001&&next[0]-1<b[0][1]-.001&&next[2]+1>b[2][0]+.001&&next[2]-1<b[2][1]-.001&&next[1]+5>b[1][0]+.001&&next[1]<b[1][1]-.001))continue;
          if(axis!==1){
            const rise=b[1][1]-state.pos[1];
            const clear=rise>0&&rise<=2&&state.ground&&!colliders.some(other=>next[0]+1>other[0][0]&&next[0]-1<other[0][1]&&next[2]+1>other[2][0]&&next[2]-1<other[2][1]&&b[1][1]+5>other[1][0]&&b[1][1]<other[1][1]);
            if(clear){next[1]=b[1][1];continue}
            next[axis]=state.vel[axis]>0?b[axis][0]-1:b[axis][1]+1;state.vel[axis]=0;
          }else{
            if(state.vel[1]<=0){next[1]=b[1][1];state.ground=true}else next[1]=b[1][0]-5;
            state.vel[1]=0;
          }
        }
        if(axis===1&&state.vel[1]<0)state.ground=false;
        state.pos=next;
      }
      if(state.pos[1]<-100)break;
    }
  }
  class Prediction {
    constructor(){this.seq=0;this.ack=0;this.received=0;this.pending=[];this.state=null;this.previous=null;this.acc=0;this.colliders=[];this.error=[0,0,0]}
    world(rows){this.colliders=boxes(rows)}
    reconcile(packet){
      if(!Number.isSafeInteger(packet.ack)||packet.ack<this.ack||packet.ack>this.seq)return false;
      if(Number.isSafeInteger(packet.received)&&packet.received>=packet.ack&&packet.received<=this.seq)this.received=Math.max(this.received,packet.received);
      const old=this.state?.pos.slice(),oldPrevious=this.previous?.slice(),oldAlive=this.state?.health>0;
      this.ack=packet.ack;this.pending=this.pending.filter(input=>input.seq>packet.ack);
      this.state=copy(packet);
      for(const input of this.pending)step(this.state,input,this.colliders);
      const delta=old?old.map((n,j)=>n-this.state.pos[j]):[0,0,0];
      // Rebase physics immediately, easing only the camera/avatar presentation.
      // Large server teleports and life changes must remain immediate.
      const smooth=old&&oldAlive&&Math.hypot(...delta)<6&&packet.health>0;
      this.error=smooth?this.error.map((n,j)=>n+delta[j]):[0,0,0];
      this.previous=smooth&&oldPrevious?oldPrevious.map((n,j)=>n-delta[j]):this.state.pos.slice();
      return true;
    }
    advance(dt,input){
      if(!this.state)return false;
      this.acc+=dt;
      let stepped=false;
      while(this.acc+1e-9>=DT){
        this.acc=Math.max(0,this.acc-DT);
        // Bound memory/prediction while a connection is stalled.
        if(this.pending.length>=90)continue;
        const command={seq:++this.seq,mx:input.mx,mz:input.mz,jump:!!input.jump};
        this.pending.push(command);
        this.previous=this.state.pos.slice();step(this.state,command,this.colliders);stepped=true;
      }
      return stepped;
    }
    // Resend until receipt is confirmed, so a rate-limited packet cannot leave
    // a permanent sequence gap. The server deduplicates before simulation.
    takeInputs(){return this.pending.filter(input=>input.seq>this.received).slice(0,32)}
    render(dt){
      const alpha=clamp(this.acc/DT,0,1),decay=Math.exp(-18*dt);
      const p=this.state.pos.map((n,j)=>this.previous[j]+(n-this.previous[j])*alpha+this.error[j]);
      this.error=this.error.map(n=>n*decay);return p;
    }
  }
  return {DT,boxes,step,Prediction};
})();
if(typeof module!=="undefined")module.exports=RuntimeMovement;

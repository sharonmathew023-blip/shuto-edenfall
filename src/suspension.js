import * as THREE from 'three';
import {clamp} from './util.js';
import {CAR_SPEC, roadX, trackY, GAP_START, GAP_END} from './config.js';

export function makeSuspension(){
  return {ready:false,roll:0,pitch:0,lift:0,casts:0,contacts:0,
    corners:Array.from({length:4},()=>({y:0,v:0,travel:0,ground:null}))};
}
const height = new Float64Array(4), solution=new THREE.Vector3();
const travel = new Float64Array(4);
const wc=CAR_SPEC.wheelbase;
// Four vertical struts. The rigid hub frame follows the contact plane and
// spring/damper displacement is resolved separately into body heave, pitch and roll.
export function fitCar(car,track,d,dt,air){
  const state=d?.suspension, r=car.root, p=r.position;
  const sn=Math.sin(r.rotation.y), cs=Math.cos(r.rotation.y);
  let n=0;
  for(let i=0;i<4;i++){
    const h=car.hubs[i], x=p.x+cs*h.hx+sn*h.hz, z=p.z-sn*h.hx+cs*h.hz;
    const foot=h.contact??=new THREE.Vector3();
    const hit=air?null:track.cast(x,z,p.y+1.6);
    h.loaded=hit!==null;
    if(h.loaded)n++;
    const s=-z, fallback=s>GAP_START&&s<GAP_END?p.y:trackY(s,clamp(x-roadX(s),-10,10));
    height[i]=hit??(air?p.y:fallback);
    foot.set(x,height[i],z);
  }
  if(state){state.casts+=air?0:4;state.contacts=n;}
  if(!air&&n){
    const front=(height[0]+height[1])*.5, rear=(height[2]+height[3])*.5;
    const pitch=Math.atan2(front-rear,wc);
    const bank=Math.atan2(height[1]+height[3]-height[0]-height[2],3.486);
    p.y=rear+(front-rear)*(1.361/wc);
    r.rotation.set(pitch,r.rotation.y,bank,'YXZ');
    if(d)d.y=p.y;
  }
  for(let i=0;i<4;i++){
    const h=car.hubs[i];
    // Solve tyre bottom in world Y, including X/Z offsets from the contact plane.
    solution.set(h.hx,h.radius,h.hz).applyQuaternion(r.quaternion);
    const offset=air?-.058:!h.loaded?-.044:clamp(height[i]+h.radius-.004-p.y-solution.y,-.067,.067);
    h.pivot.position.y=h.radius+offset;
    if(!state)continue;
    const strut=state.corners[i];
    const target=height[i];
    if(!state.ready||air||Math.abs(strut.y-target)>.44){
      strut.y=target;strut.v=0;
    }
    if(d.bounceVel<0)strut.v+=d.bounceVel;
    const steps=Math.max(1,Math.ceil(dt*120)), t=dt/steps;
    const k=h.front?355:315, c=h.front?25:23;
    for(let step=0;step<steps;step++){
      strut.v+=((target-strut.y)*k-strut.v*c)*t;
      strut.y+=strut.v*t;
    }
    strut.ground=h.loaded?target:null;
    travel[i]=strut.travel=air?0:clamp(strut.y-target,-.071,.066);
  }
  if(state){
    state.ready=true;d.bounceVel=0;
    state.lift=(travel[0]+travel[1]+travel[2]+travel[3])*.25;
    state.pitch=clamp((travel[0]+travel[1]-travel[2]-travel[3])/(2*wc),-.028,.028);
    state.roll=clamp((travel[1]+travel[3]-travel[0]-travel[2])/3.486,-.025,.025);
  }
}

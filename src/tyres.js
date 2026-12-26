import {clamp,smooth} from './util.js';
import {roadX,TUNNEL_S} from './config.js';

// Emit in world space from the tyre patches. Already emitted mist keeps travelling
// when the wheel unloads. A warm, dry shoulder gives more dust and less water.
export function wheelWake(fx,d,dt,rain,small){
  if(d.air||Math.abs(d.speed)<2)return;
  const rng=fx.fxRng,speed=Math.abs(d.speed),q=clamp(speed/57,.05,1.25),gain=small?.69:1;
  const sn=Math.sin(d.yaw),cs=Math.cos(d.yaw),fx0=-sn*Math.sign(d.speed),fz0=-cs*Math.sign(d.speed);
  const slip=clamp(Math.abs(d.slip)*3.5+(d.hand?.8:0)+d.brake*.62,0,1);
  const wet=(.44+.56*rain)*(1-.96*smooth(TUNNEL_S-6,TUNNEL_S+28,d.s));
  for(const hub of fx.car.hubs){
    if(!hub.loaded)continue;
    const {x,y,z}=hub.contact, side=hub.side;
    const dirt=smooth(8.3,9.85,Math.abs(x-roadX(-z)));
    const outX=side*cs, outZ=-side*sn;
    const power=wet*q*(1-.83*dirt)*(hub.front?.26:1)*(1+slip*.5);
    const mist=[.73,.83,.93];
    const emit=(kind,rate)=>{
      for(let i=Math.floor(gain*rate*dt+rng());i>0;i--){
        const drop=kind===0, smoke=kind===2,dust=kind===3;
        const wake=(.12+rng()*speed*dt)+rng()*.29;
        const sideSpd=(.7+rng()*2.9)*q*(drop?1.35:1);
        const fwd=speed*(drop?.17+.49*rng():.2+.27*rng());
        const kick=drop?1.12+rng()*1.96:smoke?1.17+rng():.45+.75*rng();
        fx.alpha.spawn({
          x:x+outX*(.13+rng()*.13)-fx0*wake, y:y+.045+rng()*(drop?.065:.128),
          z:z+outZ*(.13+rng()*.13)-fz0*wake, vx:outX*sideSpd+fx0*fwd,
          vz:outZ*sideSpd+fz0*fwd,vy:kick,life:drop?.22+rng()*.29:smoke||dust?.79+rng()*.89:.34+rng()*.44,
          alpha0:drop?.48+rng()*.35:smoke?.17:dust?.26:.078,
          size0:drop?.018+rng()*.038:smoke||dust?.32+rng()*.3:.24+rng()*.18,
          size1:drop?.012:smoke?2.6:dust?2:1.09,
          col0:drop?mist:smoke?[.56,.58,.62]:dust?[.49,.361,.234]:[.47,.58,.75],
          col1:dust?[.32,.26,.225]:[.31,.375,.45],gravity:drop?9.81:-.36,
          drag:drop?.63:1.92,rot:rng()*6.28,spin:rng()*3-1.5,
        });
      }
    };
    emit(0,535*power);emit(1,148*power);
    if(!hub.front)emit(2,144*slip*(1-.44*wet)*smooth(3,16,speed));
    if(dirt>.04)emit(3,125*q*dirt);
  }
}

import * as THREE from 'three';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {clamp,lerp,smooth} from './util.js';
import {TUNNEL_S} from './config.js';

export const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
// One full-screen pass, before bright-pass filtering. All samples come from the
// current frame, so film cuts, resizing, export and restarting have no history.
const fragmentShader=/*glsl*/`
varying vec2 vUv;
uniform sampler2D tDiffuse,tDepth;
uniform vec2 uClip,uFocal,uTexel;
uniform float uTime,uLength,uLoad,uSSR,uNight;
uniform vec3 uTravel;
uniform mat4 uLocal;
uniform int uSteps,uShutter,uSlices;
float eyeZ(vec2 uv){
  float depth=texture2D(tDepth,uv).x;
  return uClip.x*uClip.y / mix(uClip.y,uClip.x,depth);
}
vec2 toScreen(vec3 p){return .5-.5*uFocal*p.xy/p.z;}
float margin(vec2 uv){vec2 m=min(uv,1.-uv);return min(m.x,m.y);}

// Intersect the reflected ray with the scene's depth buffer, then refine
// the crossing. Unavailable/off-screen samples fall back to the PBR base.
vec4 traceScene(vec3 pos,vec3 ray,vec3 n,bool coat){
  float bias=coat?.035:.075;
  vec3 start=pos+n*bias;
  float last=0.;
  float limit=coat?33.:58.;
  for(int i=1;i<=26;++i){
    if(i>uSteps)break;
    float t=float(i)/float(uSteps);
    float dist=limit*t*t+1.6*t;
    vec3 p=start+ray*dist;
    if(p.z>-.11)break;
    vec2 uv=toScreen(p);
    if(margin(uv)<.002)break;
    float dz=-p.z-eyeZ(uv);
    if(dz>=0.){
      float lower=last,upper=dist;
      for(int j=0;j<4;++j){
        float mid=.5*(lower+upper);
        vec3 r=start+ray*mid;
        if(-r.z<eyeZ(toScreen(r)))lower=mid;else upper=mid;
      }
      vec3 hit=start+ray*upper;
      vec2 h=toScreen(hit);
      float gap=-hit.z-eyeZ(h);
      float trust=(1.-smoothstep(.15,.52+upper*.042,gap))*smoothstep(0.,.06,margin(h));
      trust*=1.-smoothstep(.65,1.,upper/limit);
      trust*=smoothstep(.054,.26,upper);
      vec3 c=texture2D(tDiffuse,h).rgb;
      if(!coat){
        vec2 texel=vec2(uTexel.x*.52,uTexel.y*(1.5+min(1.9,upper*.071)));
        c=c*.50+.25*(texture2D(tDiffuse,h+texel).rgb+texture2D(tDiffuse,h-texel).rgb);
      }
      return vec4(c/(1.+c*.55),trust);
    }
    last=dist;
  }
  return vec4(0.);
}

// March only within the two hot jets, clipped by opaque depth. In local
// coordinates the exhaust exits at (+/- .29, .39, length/2 + .06).
vec3 pipes(vec3 rgb,vec3 dir,float endAt){
  vec3 o=uLocal[3].xyz-vec3(0.,.39,uLength+.06);
  vec3 r=mat3(uLocal)*dir;
  vec3 inv=1./(r+vec3(1e-6));
  float extent=.95+uLoad*.91;
  vec3 a=(vec3(-.92,-.35,-.005)-o)*inv,b=(vec3(.92,.83,extent)-o)*inv;
  vec3 lo=min(a,b),hi=max(a,b);
  float first=max(0.,max(lo.x,max(lo.y,lo.z)));
  float last=min(endAt,min(hi.x,min(hi.y,hi.z)));
  if(last<=first)return rgb;
  float stepSize=(last-first)/float(uSlices);
  float opacity=0.,heat=0.;
  vec2 flow=vec2(0.);
  float clock=uTime*(5.+uLoad*4.);
  for(int k=0;k<12;k++){
    if(k>=uSlices)break;
    vec3 q=o+r*(first+(float(k)+.5)*stepSize);
    float z=q.z,age=z/extent;
    float phase=z*7.6-clock+sign(q.x)*1.74;
    float eddy=sin(phase+q.x*8.2+sin(q.y*12.-clock*.48));
    float curl=cos(phase*1.21+q.y*8.+q.x*7.);
    vec2 centre=vec2(.29+.055*z+.036*z*eddy,
      age*age*mix(.45,.17,uLoad)+.044*z*curl);
    vec2 d=(vec2(abs(q.x),q.y)-centre)/(.066+age*(.21+.050*eddy));
    float rho=exp(-dot(d,d)*1.58)*(1.-smoothstep(.32,1.,age));
    float turb=.65+.26*eddy+.09*sin(phase*3.2+q.x*35.+curl);
    opacity+=rho*turb;
    float hot=rho*(1.-smoothstep(.10,.74,age));
    flow+=vec2(eddy,curl)*hot;
    heat+=hot;
  }
  vec2 bend=(flow+heat*.43*sin(vUv.yx*290.+clock*1.5))*stepSize;
  vec3 warped=texture2D(tDiffuse,vUv+bend*vec2(uFocal.x/uFocal.y,1.)*.021).rgb;
  rgb=mix(rgb,warped,clamp(heat*stepSize*8.,0.,.93));
  float fog=1.-exp(-opacity*stepSize*(.88+uLoad*.82));
  return mix(rgb,mix(vec3(.41,.435,.46),vec3(.165,.19,.24),uNight),fog);
}

void main(){
  vec4 src=texture2D(tDiffuse,vUv);
  vec3 col=src.rgb;
  float z=eyeZ(vUv);
  vec3 p=vec3((2.*vUv-1.)/uFocal,-1.)*z;
  vec3 dir=normalize(p);
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  vec3 local=(uLocal*vec4(p,1.)).xyz;
  bool body=abs(local.x)<1.26 && abs(local.z)<uLength+.16 && local.y>-.032 && local.y<1.45;
  bool coat=body && abs(src.a-.56)<.009;
  bool wet=src.a>.1105 && src.a<.335;
  // Shutter integration using the projected motion of static world points.
  // Reject near surfaces crossing in front of the sample to keep the car sharp.
  if(!body && z<185. && uShutter>0){
    vec2 v=toScreen(p+uTravel)-vUv;
    float len=length(v);
    v*=min(1.,.042/max(.0001,len));
    if(len>uTexel.x*.86){
      float total=1.;
      for(int i=1;i<=7;++i){
        if(i>uShutter)break;
        float k=float(i)/float(uShutter);
        vec2 tap=vUv+v*k;
        float w=(1.-k*.56)*smoothstep(.78,.94,eyeZ(tap)/z);
        col+=texture2D(tDiffuse,tap).rgb*w;
        total+=w;
      }
      col/=total;
    }
  }
  if((wet||coat) && z<86. && uSSR>0.){
    if(dot(n,dir)>0.)n=-n;
    if(wet)n=normalize(n+vec3(.005*sin(5.*local.x+local.z),.003*sin(3.*local.z+uTime),0.));
    float fr=pow(1.-clamp(-dot(n,dir),0.,1.),3.);
    vec4 hit=traceScene(p,reflect(dir,n),n,coat);
    float strength=coat?.18+.5*fr:clamp((src.a-.11)*5.,0.,1.)*(.25+.27*fr);
    float w=strength*hit.a*uSSR;
    col=col*(1.-w*(coat?.54:.64))+hit.rgb*w;
  }
  if(uLoad>=0.)col=pipes(col,dir,length(p));
  gl_FragColor=vec4(col,1.);
}
`;

export function addOptics(composer,camera,mobile){
  for(const t of [composer.renderTarget1,composer.renderTarget2]){
    const depth=new THREE.DepthTexture(t.width,t.height,THREE.UnsignedIntType);
    depth.minFilter=depth.magFilter=THREE.NearestFilter;
    t.depthTexture=depth;
  }
  const pass=new ShaderPass({name:'Track optics',
    uniforms:{
      tDiffuse:{value:null},tDepth:{value:null},uTexel:{value:new THREE.Vector2()},
      uLocal:{value:new THREE.Matrix4()},uFocal:{value:new THREE.Vector2()},
      uClip:{value:new THREE.Vector2()},uTime:{value:0},uNight:{value:0},
      uShutter:{value:0},uSSR:{value:1},uSteps:{value:22},uSlices:{value:12},
      uTravel:{value:new THREE.Vector3()},uLength:{value:2.38},uLoad:{value:.3}
    },
    vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader});
  const u=pass.uniforms, inv=new THREE.Quaternion();
  pass.material.depthTest=pass.material.depthWrite=false;
  const draw=pass.render.bind(pass);
  pass.render=(renderer,write,read,dt,mask)=>{
    u.tDepth.value=read.depthTexture;
    u.uTexel.value.set(1/read.width,1/read.height);
    draw(renderer,write,read,dt,mask);
  };
  composer.addPass(pass);
  return function frame(car,track,state,d,quality,bloom){
    const live=state.screen==='drive',s=-car.root.position.z;
    const night=Math.max(1.-clamp(state.dayMix,0,1),smooth(TUNNEL_S-20,TUNNEL_S+8,s));
    const light=car.lights,forward=car.length*.5, speed=Math.abs(d.speed);
    const aim=clamp(d.steer*.75,-.19,.19);
    const fast=smooth(33,76,speed);
    const load=live?d.throttle:.55;
    const small=mobile&&!state.exporting,low=small&&quality<.73;
    const blur=!reducedMotion.matches&&fast>.01&&state.screen!=='cover'&&(live?state.camMode!==3:state.filmT<24.72);
    camera.updateMatrixWorld();
    car.body.updateWorldMatrix(true,false);
    u.uLocal.value.copy(car.body.matrixWorld).invert().multiply(camera.matrixWorld);
    u.uFocal.value.set(camera.projectionMatrix.elements[0],camera.projectionMatrix.elements[5]);
    u.uClip.value.set(camera.near,camera.far);
    u.uLength.value=forward;
    u.uTime.value=live?d.time:state.filmT;
    u.uNight.value=night;
    u.uSteps.value=low?8:small?13:24;
    u.uSlices.value=low?5:small?7:12;
    u.uLoad.value=car.style==='ev'||!car.body.visible||u.uLocal.value.elements[14]<forward-.2?-1:clamp(.06+.62*load+.3*fast,0,1);
    u.uShutter.value=blur?(low?2:small?4:7):0;
    const yaw=d.yaw-(d.slip||0);
    u.uTravel.value.set(-Math.sin(yaw),0,-Math.cos(yaw))
      .multiplyScalar((live?.012:.007)*d.speed*fast).applyQuaternion(inv.copy(camera.quaternion).invert());
    light.headlights.forEach((lamp,i)=>{
      const side=i?1:-1, angle=aim-side*.027;
      lamp.target.position.set(lamp.position.x-22*Math.tan(angle),-.49,-forward-22);
      lamp.intensity=lerp(12,510,night);
      light.beams[i].rotation.set(-.047,angle,0,'YXZ');
    });
    light.beamMat.uniforms.uOpacity.value=lerp(.003,.066,night);
    track.uniforms.uLights.value.set(night,Math.tan(aim),forward,light.brakeLight.intensity/24);
    car.mats.paint.envMapIntensity=lerp(.97,.43,night);
    car.mats.glass.envMapIntensity=lerp(1.44,.54,night);
    car.mats.headMat.color.setRGB(1.25+night*1.9,1.38+night*2.1,1.65+night*2.35);
    bloom.strength=lerp(.29,.43,night);bloom.threshold=lerp(1.03,.86,night);
  };
}


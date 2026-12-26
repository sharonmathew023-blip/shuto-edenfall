import * as THREE from 'three';
import {clamp,smooth} from './util.js';

// Shared quad ring. Rubber adheres to both tyre shoulders, including on banked curves.
export function makeSkids(parent,track,small){
  const cap=small?940:1760, pos=new THREE.BufferAttribute(new Float32Array(cap*12),3).setUsage(THREE.DynamicDrawUsage);
  const ink=new THREE.BufferAttribute(new Float32Array(cap*16),4).setUsage(THREE.DynamicDrawUsage);
  const faces=new Uint16Array(cap*6), last=new Map();
  for(let n=0;n<cap;n++){const i=n*4;faces.set([i,i+1,i+2,i+2,i+1,i+3],6*n);}
  const geometry=new THREE.BufferGeometry();geometry.setIndex(new THREE.BufferAttribute(faces,1));
  geometry.setAttribute('position',pos);geometry.setAttribute('rubber',ink);
  const material=new THREE.ShaderMaterial({
    uniforms:{now:{value:0}},side:THREE.DoubleSide,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-1,
    vertexShader:`attribute vec4 rubber;varying vec4 v;
      void main(){v=rubber;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float now;varying vec4 v;
      void main(){
        float age=now-v.z;
        if(age<0.||age>12.)discard;
        float a=(1.-smoothstep(3.5,12.,age))*v.w;
        float tread=smoothstep(.014,.065,abs(fract(v.x*4.2+.41)-.5));
        float grain=fract(sin(dot(floor(v.xy*vec2(21.,32.)),vec2(19.237,77.601)))*1562.34);
        a*=smoothstep(.0,.11,min(v.x,1.-v.x))*(.68+.24*tread+.08*grain);
        gl_FragColor=vec4(.0007,.0011,.0022,a);
      }`
  });
  const mesh=new THREE.Mesh(geometry,material);mesh.frustumCulled=false;mesh.renderOrder=3;mesh.layers.set(1);mesh.name='Tyre contact ribbons';parent.add(mesh);
  let cursor=0,count=0,mode='';
  function reset(next='drive'){
    count=cursor=0;geometry.setDrawRange(0,0);last.clear();mode=next;
  }
  function feed(id,point,angle,t,level){
    if(!point||level<.06){last.delete(id);return;}
    const prev=last.get(id),dist=prev?Math.hypot(point.x-prev.x,point.z-prev.z):Infinity;
    if(dist<.16)return;
    const w=.139, dx=Math.cos(angle)*w,dz=-Math.sin(angle)*w;
    const left=track.cast(point.x-dx,point.z-dz),right=track.cast(point.x+dx,point.z+dz);
    if(left===null||right===null){last.delete(id);return;}
    const next={x:point.x,z:point.z,left:[point.x-dx,left+.007,point.z-dz],right:[point.x+dx,right+.007,point.z+dz],t,level,length:dist<5?prev.length+dist:0};
    last.set(id,next);if(dist>5)return;
    const i=cursor*4;
    for(let k=0;k<4;k++){
      const q=k<2?prev:next;
      pos.setXYZ(i+k,...(k%2?q.right:q.left));
      ink.setXYZW(i+k,k%2,q.length,q.t,q.level);
    }
    cursor=(cursor+1)%cap;count=Math.min(count+1,cap);
    geometry.setDrawRange(0,count*6);pos.needsUpdate=ink.needsUpdate=true;
  }
  function drive(d,car){
    if(mode!=='drive')reset();
    material.uniforms.now.value=d.time;
    const slip=clamp(Math.abs(d.slip)*3.8,0,1);
    const skid=smooth(2.5,9,Math.abs(d.speed));
    for(const h of car.hubs){
      const power=Math.max(d.brake?(h.front?.92:.65):0,h.front?.29*slip:Math.max(d.hand?.98:0,slip));
      feed(h.name,h.loaded?h.contact:null,d.yaw+h.pivot.rotation.y,d.time,skid*power);
    }
  }
  // Bake the two braking events into the same ring on film entry. Negative ages
  // stay invisible, so forward and backward seeks produce identical tracks.
  function film(t,filmData){
    if(mode!=='film'){
      reset('film');
      for(const [a,b] of [[18.145,18.45],[20.95,21.28]]){
        last.clear();
        for(let i=Math.round(a*60);i<=Math.round(b*60);i++){
          const frame=filmData.frames[i];
          for(const side of [-1,1]){
            const c=Math.cos(frame.yaw),s=Math.sin(frame.yaw);
            feed(side,{x:frame.x+c*side*.883+s*1.361,z:frame.z-s*side*.883+c*1.361},frame.yaw,i/60,.75);
          }
        }
      }
    }
    material.uniforms.now.value=t;
  }
  reset();
  return {drive,film,reset,mesh,get count(){return count;}};
}

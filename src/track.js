import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { clamp, smooth, mulberry32, lerp, canvasTexture } from './util.js';
import { WORLD_START, WORLD_END, GAP_START, GAP_END, ROAD_HALF, RAMP_START, TUNNEL_S,
  deckY, roadX, roadBaseY, roadYaw, gradeBank, trackY } from './config.js';

// 6.4 m repeating chip seal. Height, roughness, grit and cut masks share one mip chain.
// The same millimetre relief is baked into the contact mesh and differentiated for shading.
function asphaltField(small) {
  const size = small ? 512 : 1024, mask=size-1, rng = mulberry32(194485);
  const tile = canvasTexture(size,size,(g,w,h)=>{
    g.scale(w/1024,h/1024);
    g.fillStyle='#999';g.fillRect(0,0,1024,1024);
    for(let n=0;n<17000;n++){
      const v=65+Math.floor(rng()*158);
      g.fillStyle='rgb('+v+','+v+','+v+')';
      g.fillRect(rng()*1024,rng()*1024,1+rng()*3,1+rng()*2.5);
    }
    g.lineJoin='round';g.lineCap='round';
    function crack(x,y,angle,count,depth) {
      const path=new Path2D(); path.moveTo(x,y);
      for(let i=0;i<count;i++){
        const a=angle+(rng()-.5)*1.55, step=4+15*rng();
        x+=Math.cos(a)*step;y+=Math.sin(a)*step;path.lineTo(x,y);
        if(depth&&rng()<.11)crack(x,y,a+(rng()<.5?1:-1),4+Math.floor(9*rng()),0);
      }
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
        g.save();g.translate(i*1024,j*1024);
        g.strokeStyle='rgba(80,80,80,.34)';g.lineWidth=depth?6:3;g.stroke(path);
        g.strokeStyle='#161616';g.lineWidth=depth?2.1:1.2;g.stroke(path);
        g.restore();
      }
    }
    for(let i=0;i<6;i++)crack(1024*rng(),1024*rng(),rng()*6.28,16+Math.floor(24*rng()),1);
  },{wrap:true,srgb:false,aniso:small?4:8});
  const src=tile.image.getContext('2d').getImageData(0,0,size,size).data;
  tile.dispose();
  const data=new Uint8Array(src.length), normals=new Uint8Array(src.length);
  for(let k=0;k<src.length;k+=4){
    const raw=src[k], grit=(rng()+rng()+rng()-1.5)*55;
    data[k]=clamp(raw+grit*.75,0,255);
    data[k+1]=clamp(172+grit*.48+(raw-153)*.29,58,241);
    data[k+2]=clamp(raw+grit,0,255);data[k+3]=clamp((105-raw)*3,0,255);
  }
  function tex(bytes){
    const t=new THREE.DataTexture(bytes,size,size,THREE.RGBAFormat);
    t.generateMipmaps=true;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;
    t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=small?4:8;t.needsUpdate=true;return t;
  }
  const height=(i,j)=>data[4*((i&mask)+(j&mask)*size)];
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const k=4*(i+j*size);
    normals[k]=clamp(128+.68*(height(i-1,j)-height(i+1,j)),0,255);
    normals[k+1]=clamp(128+.68*(height(i,j-1)-height(i,j+1)),0,255);
    normals[k+2]=250;normals[k+3]=255;
  }
  const micro=(x,s)=>(height(Math.floor(x*size/6.4),Math.floor(s*size/6.4))-153)*.000039;
  return {map:tex(data),normal:tex(normals),micro};
}

const roadVary=`varying vec2 vLane; varying vec4 vMirror; varying vec3 vDeck;`;
const roadPars=`
  uniform sampler2D uAggregate, uReflection;
  uniform float uNight, uTime, uWet, uMirrorOn;
  uniform vec4 uCar,uLights;
  uniform vec3 uAsphalt;
  uniform float uAir;
  float field(vec2 p){
    vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    vec4 h=fract((vec4(i.x,i.x+1.,i.x,i.x+1.)*.1031+vec4(i.yy,i.yy+1.)*.11369));
    h=fract(h*(h+33.33)*(h+19.19));
    return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
  }
  float stripe(float d,float halfW,float aa){return (1.-smoothstep(halfW-aa,halfW+aa,abs(d)))*min(1.,halfW/aa);}
`;
const surface=`
  vec2 p=vLane;
  float lane=p.x, s=p.y;
  float reach=length(cameraPosition-vDeck);
  vec4 chip=texture2D(uAggregate,p/6.4);
  vec4 fine=texture2D(uAggregate,vec2(p.y,-p.x)/2.15);
  float underpass=smoothstep(1466.,1510.,s);
  float blotch=field(p*vec2(.58,.17)+3.3)*.52+field(p*.96)*.28+field(p*.12)*.20;
  float rut=abs(abs(mod(lane+sin(s*.105)*.058,3.25)-1.625)-.87);
  float worn=(1.-smoothstep(.1,.36,rut))*(.32+.62*field(vec2(lane*3.,s*.2)));
  float water=uWet*(1.-.77*underpass);
  float puddle=water*smoothstep(.32,.68,blotch+.04*worn+fine.b*.04);
  float cuts=chip.a*smoothstep(.15,.6,field(p*.22));
  float grit=clamp(.18+chip.b*.8+fine.b*.48,.16,1.55);
  float joint=stripe(mod(s+15.,52.)-26.,.021,max(.003,.5*fwidth(s)));
  float tar=(1.-cuts*.82)*(1.-worn*.32)*(1.-joint*.64);
  vec3 asphalt=uAsphalt*grit*tar*(1.30-.42*puddle);
  float fuzz=max(.002,.65*fwidth(lane));
  float yellow=stripe(abs(lane)-.15,.057,fuzz);
  float white=stripe(abs(lane)-9.45,.076,fuzz);
  float dashed=stripe(abs(lane)-3.25,.068,fuzz);
  float dash=1.-smoothstep(2.12,2.24,abs(mod(s+5.,12.)-6.));
  white=max(white,dashed*max(dash,smoothstep(813.,822.,s)*(1.-smoothstep(898.,962.,s))));
  float ink=max(white,yellow)*smoothstep(.18,.54,chip.b+.17*fine.b)*(1.-.8*cuts)*(1.-joint*.65);
  vec3 paint=mix(vec3(.65,.72,.78),vec3(.96,.54,.036),yellow);
  diffuseColor.rgb=mix(asphalt,paint,ink*.90);
  roughnessFactor=clamp(mix(chip.g,.18,puddle*.86)-.075*worn+.05*ink,.16,.88);
`;
const reflection=`
  vec2 uvp=vMirror.xy/max(.001,vMirror.w);
  float margin=min(min(uvp.x,1.-uvp.x),min(uvp.y,1.-uvp.y));
  vec2 rip=vec2(sin(lane*2.3+s*1.1+uTime*3.1),sin(s*2.8-uTime*2.4))*.00095;
  rip+=(vec2(chip.b,fine.b)-.6)*vec2(.008,.031)*(1.-.55*puddle);
  float spread=(.0009+.014*roughnessFactor);
  vec3 reflected=texture2D(uReflection,uvp+rip).rgb*.55;
  reflected+=texture2D(uReflection,uvp+rip+vec2(spread*.44,spread)).rgb*.225;
  reflected+=texture2D(uReflection,uvp+rip-vec2(spread*.44,spread)).rgb*.225;
  reflected=reflected/(vec3(1.)+reflected*1.16);
  float fresnel=pow(1.-max(0.,dot(normalize(vViewPosition),normal)),3.);
  float mirror=water*(.16+.52*puddle+.19*fresnel)*(.5+.68*uNight)*(1.-.78*ink)*tar;
  vec2 delta=vDeck.xz-uCar.xy;
  vec2 local=vec2(dot(delta,uCar.zw),dot(delta,vec2(-uCar.w,uCar.z)));
  float ao=(1.-smoothstep(.58,1.23,length(local/vec2(1.13,2.67))))*(1.-uAir);
  outgoingLight=outgoingLight/(1.+.42*outgoingLight);
  outgoingLight+=reflected*mirror*uMirrorOn*smoothstep(.0,.05,margin);
  outgoingLight+=vec3(.013,.017,.029)*(1.-.7*uNight)*grit*tar;
  outgoingLight+=paint*ink*(.081+.026*uNight);
  // Grazing wet-road scatter beneath the two steerable spotlights.
  float ahead=-local.y-uLights.z;
  float span=.27+max(0.,ahead)*.175;
  float offset=abs(local.x+ahead*uLights.y)-(.60+.027*ahead);
  float pool=exp(-1.20*offset*offset/(span*span))*smoothstep(.12,3.9,ahead)*(1.-smoothstep(4.,32.,ahead));
  float aft=local.y-uLights.z;
  float rear=exp(-max(aft,0.)*1.11-3.*pow(abs(abs(local.x)-.68),2.))*smoothstep(-.2,.28,aft);
  outgoingLight+=vec3(.112,.16,.225)*pool*uLights.x*(.59+.41*grit)*tar*(1.-uAir);
  outgoingLight+=vec3(.23,.003,.006)*rear*(.21+uLights.w)*water*(1.-uAir);
  outgoingLight*=1.-.84*ao;
  #include <opaque_fragment>
  gl_FragColor.a=.11+.20*clamp((.26+.74*puddle)*water*(1.-ink*.93)*(1.-ao),0.,1.);
`;

function trackMaterial(field,uniforms){
  const mat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.5,metalness:.045,
    normalMap:field.normal,normalScale:new THREE.Vector2(.19,.19)});
  mat.name='Wet chip seal • 6.4m';
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader=roadVary+'\nuniform mat4 uMirrorMatrix;\n'+shader.vertexShader.replace('#include <project_vertex>',`
      vLane=uv*6.4; vDeck=position;vMirror=uMirrorMatrix*vec4(position,1.);
      #include <project_vertex>`);
    shader.fragmentShader=roadVary+roadPars+shader.fragmentShader
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n'+surface)
      .replace('#include <opaque_fragment>',reflection);
  };
  return mat;
}

export function buildTrack(group,city,small,curbMat){
  const field=asphaltField(small);
  // The planar image fills rays that leave the screen. Only the banked mesh draws asphalt.
  const size=small?512:896;
  const probe=new Reflector(new THREE.PlaneGeometry(.05,.05),{clipBias:.0004,textureWidth:size,textureHeight:size,multisample:0});
  probe.name='Road mirror';probe.frustumCulled=false;probe.renderOrder=-15;
  probe.material.colorWrite=false;probe.material.depthWrite=false;probe.rotation.x=-Math.PI/2;
  const uniforms=Object.assign(probe.material.uniforms,{
    uTime:{value:0},uNight:{value:0},uWet:{value:city.wet},uAir:{value:0},uMirrorOn:{value:1},
    uFogDensity:{value:0},uFogColor:{value:new THREE.Color()},uAsphalt:{value:new THREE.Color()},
    uLights:{value:new THREE.Vector4()},uMirrorMatrix:{value:new THREE.Matrix4()},uCar:{value:new THREE.Vector4()},
    uAggregate:{value:field.map},uReflection:{value:probe.getRenderTarget().texture}
  });
  const mirror=probe.onBeforeRender, inv=new THREE.Matrix4();
  probe.onBeforeRender=function(renderer,scene,camera){
    mirror.call(this,renderer,scene,camera);
    uniforms.uMirrorMatrix.value.multiplyMatrices(uniforms.textureMatrix.value,inv.copy(this.matrixWorld).invert());
  };
  group.add(probe);
  const mat=trackMaterial(field,uniforms),chunks=[];
  const width=ROAD_HALF*2, columns=small?24:36, stride=columns+1;
  const sides=new THREE.MeshStandardMaterial({color:0x353943,roughness:.82,side:THREE.DoubleSide});
  for(const [start,end] of [[WORLD_START-22,GAP_START],[GAP_END,WORLD_END+80]]){
    const count=Math.ceil((end-start)/80);
    for(let n=0;n<count;n++){
      const a=lerp(start,end,n/count), b=lerp(start,end,(n+1)/count);
      const rows=Math.ceil((b-a)/(small?.61:.43));
      const positions=[],uv=[],idx=[],edge=[],eidx=[],pave=[],pidx=[];
      for(let r=0;r<=rows;r++){
        const s=lerp(a,b,r/rows),x=roadX(s);
        for(let j=0;j<=columns;j++){
          const lat=width*j/columns-ROAD_HALF;
          const y=trackY(s,lat)+field.micro(lat,s);
          positions.push(x+lat,y,-s);uv.push(lat/6.4,s/6.4);
          const i=r*stride+j;
          if(j<columns&&r<rows)idx.push(i,i+1,i+stride,i+1,i+stride+1,i+stride);
        }
        for(const sign of [-1,1]){
          const lat=sign*ROAD_HALF,y=trackY(s,lat),k=edge.length/3;
          edge.push(x+lat,y+.167,-s, x+lat,y-1.4,-s);
          pave.push(x+lat,y+.167,-s, x+sign*14.8,roadBaseY(s)+.16,-s);
          if(r<rows){
            eidx.push(k,k+1,k+4,k+1,k+5,k+4);
            if(sign===1)pidx.push(k,k+1,k+4,k+1,k+5,k+4);
            else pidx.push(k,k+4,k+1,k+1,k+4,k+5);
          }
        }
      }
      function piece(pos,ix,material,name,tuv){
        const geo=new THREE.BufferGeometry();
        geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
        if(tuv)geo.setAttribute('uv',new THREE.Float32BufferAttribute(tuv,2));
        geo.setIndex(ix);geo.computeVertexNormals();geo.computeBoundingSphere();
        const mesh=new THREE.Mesh(geo,material);mesh.receiveShadow=true;mesh.name=name;group.add(mesh);
        return mesh;
      }
      const deck=piece(positions,idx,mat,'Asphalt '+n,uv);
      // The mirrored camera only sees layer 0. Never read its own framebuffer.
      deck.layers.set(1);
      const kerb=piece(edge,eidx,sides,'Kerb'), walk=piece(pave,pidx,curbMat,'Pavement');
      chunks.push({a,b,rows,deck,walk,kerb,geo:deck.geometry});
    }
  }
  // A station lookup narrows each vertical suspension ray to two triangles,
  // with adjacent cells tested at chunk boundaries. All hits use the drawn vertices.
  const ray=new THREE.Ray(new THREE.Vector3(),new THREE.Vector3(0,-1,0));
  const A=new THREE.Vector3(),B=new THREE.Vector3(),C=new THREE.Vector3(),pt=new THREE.Vector3();
  function cast(x,z,from=32){
    const s=-z;
    for(const chunk of chunks){
      if(s<chunk.a-.0001||s>chunk.b+.0001)continue;
      const {geo,rows,a,b}=chunk,attr=geo.attributes.position,idx=geo.index.array;
      const row=clamp(Math.floor(rows*(s-a)/(b-a)),0,rows-1);
      const col=clamp(Math.floor((x-roadX(s)+ROAD_HALF)*columns/width),0,columns-1);
      ray.origin.set(x,from,z);
      for(const add of [0,-1,1]){
        const c=col+add;if(c<0||c>=columns)continue;
        const k=(row*columns+c)*6;
        for(let j=k;j<k+6;j+=3){
          A.fromBufferAttribute(attr,idx[j]);B.fromBufferAttribute(attr,idx[j+1]);C.fromBufferAttribute(attr,idx[j+2]);
          if(ray.intersectTriangle(A,B,C,false,pt))return pt.y;
        }
      }
    }
    return null;
  }
  const up=new THREE.Vector3(0,0,1),axis=new THREE.Vector3();
  function focus(x,z,yaw,air,quality){
    const s=-z,lat=x-roadX(s);
    const bank=gradeBank(s),slope=(trackY(s+1,lat)-trackY(s-1,lat))*.5;
    // Blend to the far landing height over the open gap.
    const gap=s>=GAP_START&&s<GAP_END;
    probe.position.set(x,gap?lerp(deckY(GAP_START),roadBaseY(GAP_END),(s-GAP_START)/(GAP_END-GAP_START)):trackY(s,lat),z);
    axis.set(-bank,1,gap||Math.abs(s-GAP_START)<1.2?0:slope).normalize();
    probe.quaternion.setFromUnitVectors(up,axis);
    uniforms.uCar.value.set(x,z,Math.cos(yaw),-Math.sin(yaw));
    uniforms.uAir.value=air?1:0;
    // Hysteresis avoids paying for a second scene pass on alternating levels.
    const enabled=quality>=(probe.visible?.73:.86);
    uniforms.uMirrorOn.value=enabled?1:0;
    probe.visible=enabled;
    for(const chunk of chunks){
      const near=chunk.a<s+680&&chunk.b>s-680;
      chunk.deck.visible=chunk.kerb.visible=chunk.walk.visible=near;
    }
  }
  return {probe,uniforms,mat,cast,chunks,focus,dispose(){field.map.dispose();field.normal.dispose();}};
}


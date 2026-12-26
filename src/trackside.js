import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {WORLD_START,TUNNEL_S,roadX,roadYaw,trackY,roadBaseY} from './config.js';
import {lerp,mulberry32,canvasTexture,clamp} from './util.js';

// Each model combines its painted parts before instancing. No per-person scene nodes.
function model(build){
  const pieces=[];
  function part(g,tint,x,y,z,angle=0){
    g.rotateZ(angle);g.translate(x,y,z);g.deleteAttribute('uv');
    const a=new Float32Array(g.attributes.position.count*3),color=new THREE.Color(tint);
    for(let i=0;i<a.length;i+=3)color.toArray(a,i);
    g.setAttribute('color',new THREE.BufferAttribute(a,3));pieces.push(g);
  }
  const box=(w,h,d,...args)=>part(new THREE.BoxGeometry(w,h,d),...args);
  const cyl=(a,b,h,...args)=>part(new THREE.CylinderGeometry(a,b,h,9,1,true),...args);
  build(box,cyl,part);
  const geo=mergeGeometries(pieces,false);pieces.forEach(g=>g.dispose());return geo;
}
function spectator(variant){
  return model((box,cyl,part)=>{
    const coat=[0x459bcb,0xed7142,0xe9e3c9,0x7057a8,0x375255][variant];
    const skin=[0xf3b391,0xaf7154,0xdb9568][variant%3];
    const pants=variant===3?0x534856:0x232a37;
    for(const side of [-1,1]){
      box(.141,.75,.161,pants,side*.111,.46,0,side*.053);
      box(.153,.092,.268,0x181b24,side*.13,.055,.032);
      const raised=variant===1||variant===4&&side>0;
      box(.116,.52,.148,coat,side*(raised?.316:.255),raised?1.53:1.166,.048,-side*(raised?.55:-.12));
      box(.105,.123,.13,skin,side*(raised?.45:.289),raised?1.768:.867,.069);
    }
    cyl(.231,.222,.658,coat,0,1.115,0);
    box(.355,.128,.347,coat,0,1.39,0);
    box(.02,.6,.022,0x232332,0,1.15,.224);
    cyl(.084,.09,.12,skin,0,1.475,0);
    part(new THREE.SphereGeometry(.139,7,5).scale(.9,1.15,.96),skin,0,1.629,.012);
    part(new THREE.SphereGeometry(.144,7,4,0,Math.PI*2,0,1.8),variant===4?0xf86628:0x251c20,0,1.667,-.011);
    if(variant===4)box(.225,.024,.12,0xe14c15,0,1.671,.134);
    if(variant===1)box(.118,.176,.028,0x192436,.45,1.866,.07);
  });
}

export function installTrackside(group,city,small){
  const night=city.id==='tokyo', rand=mulberry32(city.seed+312);
  const accent=night?0x2cddf8:0xffbc23;
  const base=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.64,metalness:.07,emissive:0x04050a});
  const barrier=model((box)=>{
    box(.49,.215,3.98,0x454956,0,.098,0);
    box(.34,.63,3.97,0x647182,0,.492,0);
    box(.36,.073,3.99,0xd1d9df,0,.835,0);
    for(const sign of [-1,1]){
      box(.39,.56,.1,0x252936,0,.49,sign*1.87);
      box(.41,.123,.135,accent,0,.704,sign*1.87);
    }
  });
  const cone=model((box,cyl)=>{
    box(.408,.055,.408,0x1e252b,0,.029,0);
    const radius=y=>.175-y*.232;
    const marks=[.05,.246,.344,.436,.5,.63];
    for(let i=0;i<marks.length-1;i++){
      const a=marks[i],b=marks[i+1];cyl(radius(b),radius(a),b-a,i%2?0xfdf6dc:0xff4511,0,(a+b)*.5,0);
    }
  });
  const tyre=model((box,cyl,part)=>{
    cyl(.351,.351,.226,0x121520,0,.118,0);
    for(const y of [.014,.218])part(new THREE.TorusGeometry(.283,.073,5,13).rotateX(Math.PI/2).scale(1,.45,1),0x212634,0,y,0);
    cyl(.21,.21,.235,0x0b0c10,0,.116,0);
    for(const h of [.067,.162])cyl(.354,.354,.016,0x050609,0,h,0);
  });
  const people=Array.from({length:5},(_,i)=>spectator(i));
  const sign=canvasTexture(768,128,(g,w,h)=>{
    g.fillStyle='#0e1221';g.fillRect(0,0,w,h);
    g.fillStyle=night?'#18e0ff':'#ffbc21';g.fillRect(0,0,w,7);
    for(let x=-20;x<176;x+=52){
      g.beginPath();g.moveTo(x,20);g.lineTo(x+32,20);g.lineTo(x+90,64);g.lineTo(x+32,110);g.lineTo(x,110);g.lineTo(x+55,64);g.fill();
    }
    g.font='italic 900 62px Arial';g.fillStyle='#e0ecff';g.fillText('SHUTO',263,86);
    g.fillStyle=night?'#21dafa':'#ffb622';g.fillText('EDENFALL',491,86,257);
  },{aniso:4});
  const stripe=new THREE.MeshBasicMaterial({map:sign,color:new THREE.Color(1.36,1.43,1.5)});
  const ad=new THREE.PlaneGeometry(3.56,.548), phone=new THREE.PlaneGeometry(.079,.116);
  const flash=new THREE.MeshBasicMaterial({color:new THREE.Color(1.85,2.5,3.7),side:THREE.DoubleSide});
  const bySection=new Map(), temp=new THREE.Object3D(), batches=[];
  const counts={barriers:0,tyres:0,cones:0,spectators:0};
  function place(geo,type,station,lat,y,yaw,scale=1,mat=base,tilt=0){
    const key=type+'-'+Math.floor(station/128)+'-'+geo.id;
    if(!bySection.has(key))bySection.set(key,{geo,mat,type,centre:128*(Math.floor(station/128)+.5),items:[]});
    temp.position.set(roadX(station)+lat,y,-station);
    temp.rotation.set(tilt,yaw,0,'YXZ');temp.scale.setScalar(scale);temp.updateMatrix();
    bySection.get(key).items.push(temp.matrix.clone());
    if(type in counts)counts[type]++;
  }
  function surface(s,dist,side){
    return lerp(trackY(s,side*10)+.167,roadBaseY(s)+.16,clamp((dist-10)/4.8,0,1));
  }
  for(let k=0,s=WORLD_START+4;s<TUNNEL_S-14;k++,s+=4){
    if((s>843&&s<989)||Math.abs(s-547)<8)continue;
    for(const side of [-1,1]){
      const yaw=roadYaw(s), q=side>0?k:k+9;
      const dist=10.29, floor=surface(s,dist,side), face=yaw-side*Math.PI/2;
      const pitch=Math.atan((surface(s+2,dist,side)-surface(s-2,dist,side))/4);
      const bank=q%24;
      if(bank<16 || s>=810&&s<900 || s>=1100){
        place(barrier,'barriers',s,side*dist,floor-.035,yaw,1,base,pitch);
        if(bank%5<3)place(ad,'signage',s,side*(dist-.18),floor+.465,face,1,stripe);
        if(s<818 || s>1014){
          if((q%38<15 || (s>-54&&s<5)) && (s<1080||side>0)){
            for(let i=0;i<5;i++){
              if(rand()<.13)continue;
              const u=s-1.57+i*.8+(rand()-.5)*.22,dd=11.06+rand()*.78;
              const v=Math.floor(rand()*people.length),h=.89+.193*rand(),dir=face+(rand()-.5)*.78;
              const y=surface(u,dd,side);
              place(people[v],'spectators',u,side*dd,y,dir,h);
              if(v===1)place(phone,'lights',u+Math.sin(dir)*.45*h,side*dd+Math.cos(dir)*.45*h+Math.sin(dir)*.095,y+1.86*h,dir,h,flash);
            }
          }
        }
      }
      if(bank>=16&&bank<=18)for(let m=0;m<5;m++){
        const u=s-1.52+m*.755;
        for(let j=0;j<3;j++)place(tyre,'tyres',u,side*10.43,surface(u,10.43,side)+.025+j*.255,rand()*3.1);
      }
      if(bank>=18||bank===0||s>802&&s<843){
        const lat=side*(9.71-.23*Math.sin(.45*bank));
        place(cone,'cones',s,lat,trackY(s,lat),yaw,.93+rand()*.13);
      }
    }
  }
  for(const {geo,mat,type,centre,items} of bySection.values()){
    const mesh=new THREE.InstancedMesh(geo,mat,items.length);
    items.forEach((m,i)=>mesh.setMatrixAt(i,m));
    mesh.name='Circuit / '+type;
    mesh.receiveShadow=!small;
    // Nearby spectators still show in SSR. Skip the second full crowd draw on phones.
    if(small&&(type==='tyres'||type==='spectators'||type==='lights'))mesh.layers.set(1);
    mesh.computeBoundingSphere(); group.add(mesh);
    const cut=type==='barriers'?425:type==='signage'?285:type==='tyres'||type==='cones'?190:125;
    batches.push({mesh,centre,range:64+(small?.74:1)*cut});
  }
  return {counts,batches,focus(station,quality){
    for(const b of batches)b.mesh.visible=Math.abs(b.centre-station)<b.range*(quality<.7?.87:1);
  }};
}


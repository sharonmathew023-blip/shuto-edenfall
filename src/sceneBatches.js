import * as THREE from 'three';

// Pack static triangles by neighbourhood and material. UVs are preserved,
// so shop graphics and facade lights still use the live time-of-day materials.
function bake(parent,roots,rigid=false) {
  const batches=new Map(),added=[],p=new THREE.Vector3(),normal=new THREE.Vector3(),normals=new THREE.Matrix3();
  const toLocal=new THREE.Matrix4().copy(parent.matrixWorld).invert(),model=new THREE.Matrix4();
  for(const root of roots)root.traverseVisible(mesh=>{
    if(!mesh.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.layers.mask!==1||mesh.name==='Road mirror')return;
    const geo=mesh.geometry,attr=geo.attributes;
    if(!attr.normal||!attr.uv||attr.color||geo.drawRange.count!==Infinity)return;
    const multiple=Array.isArray(mesh.material);
    const mats=multiple?mesh.material:[mesh.material];
    if(mats.some(m=>m.isShaderMaterial||!m.visible||(!rigid&&m.transparent)))return;
    model.multiplyMatrices(toLocal,mesh.matrixWorld); normals.getNormalMatrix(model);
    const zone=rigid?0:Math.floor(-model.elements[14]/390);
    const ix=geo.index;
    const groups=multiple?geo.groups:[{start:0,count:ix?ix.count:attr.position.count,materialIndex:0}];
    for(const {start,count,materialIndex} of groups){
      const mat=mats[materialIndex];
      const id=mat.userData.batch||mat.id;
      const key=zone+'|'+id+'|'+mesh.castShadow+'|'+mesh.receiveShadow;
      if(!batches.has(key))batches.set(key,{pos:[],nor:[],uv:[],mat,cast:mesh.castShadow,receive:mesh.receiveShadow});
      const b=batches.get(key);
      for(let i=start;i<start+count;i++){
        const j=ix?ix.getX(i):i;
        p.fromBufferAttribute(attr.position,j).applyMatrix4(model);
        normal.fromBufferAttribute(attr.normal,j).applyNormalMatrix(normals);
        b.pos.push(p.x,p.y,p.z);b.nor.push(normal.x,normal.y,normal.z);
        b.uv.push(attr.uv.getX(j),attr.uv.getY(j));
      }
    }
    added.push(mesh);
  });
  for(const b of batches.values()){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(b.pos,3));
    geo.setAttribute('normal',new THREE.Float32BufferAttribute(b.nor,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(b.uv,2));
    geo.computeBoundingSphere();
    const part=new THREE.Mesh(geo,b.mat);
    part.name=rigid?'Intact assembly':'Street block';
    part.castShadow=b.cast;part.receiveShadow=b.receive;
    parent.add(part);
  }
  if(!rigid)for(const mesh of added.reverse()){
    if(mesh.children.length)mesh.layers.disableAll(); // retain the transform for signs
    else mesh.removeFromParent();
  }
}
// Keep the chassis and each rotating wheel in its own local frame.
export function packVehicle(root,body,hubs){
  root.updateMatrixWorld(true);
  bake(body,[...body.children]);
  for(const h of hubs)bake(h.wheel,[...h.wheel.children]);
}
export function packCity(group,city,anchors){
  group.updateMatrixWorld(true);
  const moving=new Set([anchors.skywalk.root,anchors.towerL.root,anchors.towerR.root,
    ...city.traffic.map(t=>t.group),...city.boats,...city.slabs.flatMap(s=>[s.pivot,s.hole]),
    ...city.cracks.map(c=>c.mesh),city.skyKoi]);
  const blocks=group.children.filter(m=>!moving.has(m)&&!m.isLight);
  bake(group,blocks);
  // Render intact assemblies as a few draws. At failure, switch to the original
  // hierarchy so each floor, joint and pane keeps its independent animation.
  for(const item of [anchors.towerL,anchors.towerR,anchors.skywalk]){
    const compact=new THREE.Group();
    group.add(compact);bake(compact,[item.root],true);
    item.compact=compact;
  }
  for(const t of city.traffic)bake(t.group,[...t.group.children]);
}


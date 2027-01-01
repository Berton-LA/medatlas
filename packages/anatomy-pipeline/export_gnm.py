"""Convert Google's Apache-2.0 GNM OpenXR Head V4.0 to glTF. Requires numpy."""
from pathlib import Path
import hashlib, json, struct, sys
import numpy as np

def build(source, output):
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != '92b12b276fa9612c529ff58ff68847691ba31ec3551f498f8f7e32a5dc544229':
        raise ValueError('Expected Google gnm_openxr_head.npz v4_0')
    a = np.load(source, allow_pickle=False)
    v, faces = a['template_vertex_positions'], a['triangles']
    groups = dict(zip(a['vertex_group_names'], a['vertex_groups']))
    # Omit the clear corneal shell in this opaque vertex-color export.
    faces=faces[~(groups["eye_exteriors"][faces]>.5).all(axis=1)]
    colors = np.tile([.79,.47,.31], (len(v),1))
    for name, color in [('mouth_sock',[.18,.035,.03]),('tongue',[.68,.12,.13]),
                        ('gums',[.61,.23,.21]),('teeth',[.95,.90,.8]),
                        ('scleras',[.92,.88,.82]),('irises',[.05,.16,.16]),('pupils',[.008,.009,.01])]:
        colors[groups[name]>.5] = color
    basis = dict(zip(a['expression_names'],a['expression_basis']))
    targets = {'blink':['eyes_closed'],'smile':['lip_corner_puller','cheek_raiser'],
               'brow':['inner_brow_raiser','outer_brow_raiser'],'puff':['cheek_puff'],
               'jaw':['jaw_drop'],'tongue':['tongue_out','jaw_drop']}
    blob, views, acc = bytearray(), [], []
    def put(data, index=False):
        data = np.asarray(data, dtype='<u2' if index else '<f4')
        raw = data.tobytes()
        views.append(dict(buffer=0,byteOffset=len(blob),byteLength=len(raw),target=34963 if index else 34962))
        blob.extend(raw)
        blob.extend(bytes(-len(blob)%4))
        acc.append(dict(bufferView=len(views)-1,componentType=5123 if index else 5126,
                        type='SCALAR' if index else 'VEC3',count=len(data),
                        min=np.atleast_1d(data.min(0)).tolist(),max=np.atleast_1d(data.max(0)).tolist()))
        return len(acc)-1
    def normals(points):
        p,q,r=points[faces].transpose(1,0,2)
        normal=np.zeros_like(points)
        for i in range(3):
            np.add.at(normal,faces[:,i],np.cross(q-p,r-p))
        return normal/np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-12)
    n=normals(v)
    prim=dict(attributes=dict(POSITION=put(v),NORMAL=put(n),COLOR_0=put(colors)),
              indices=put(faces.flatten(),True),targets=[],material=0)
    for name,keys in targets.items():
        d=sum(basis[k] if k in basis else basis[k+'_l']+basis[k+'_r'] for k in keys)
        prim['targets'].append(dict(POSITION=put(d),NORMAL=put(normals(v+d)-n)))
    gltf=dict(asset=dict(version='2.0',copyright='Google LLC, GNM v4.0. Modified for MedAtlas. Apache-2.0'),
              scenes=[dict(nodes=[0])],scene=0,nodes=[dict(mesh=0)],materials=[dict(doubleSided=True,
              pbrMetallicRoughness=dict(metallicFactor=0,roughnessFactor=.82))],
              meshes=[dict(primitives=[prim],weights=[0]*len(targets),extras=dict(targetNames=list(targets)))],
              buffers=[dict(byteLength=len(blob))],bufferViews=views,accessors=acc)
    raw=json.dumps(gltf,separators=(',',':')).encode()
    raw+=b' '*(-len(raw)%4)
    output.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(raw)+len(blob),len(raw),b'JSON')+raw+
                       struct.pack('<I4s',len(blob),b'BIN\0')+blob)

if __name__=='__main__':
    build(Path(sys.argv[1]),Path(sys.argv[2]))

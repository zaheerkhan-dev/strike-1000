"""Minimal glTF-binary reader / repacker (numpy only)."""
import json
import struct
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
CODE = {np.dtype(v): k for k, v in CT.items()}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
KIND = {v: k for k, v in NC.items()}


class Glb:
    def __init__(self, src):
        b = src if isinstance(src, bytes) else open(src, 'rb').read()
        n = struct.unpack_from('<I', b, 12)[0]
        self.j = json.loads(b[20:20 + n])
        o = 20 + n
        self.b = b[o + 8:o + 8 + struct.unpack_from('<I', b, o)[0]] if o < len(b) else b''
        self.new = {}                                  # accessor index -> replacement array
        self.new_img = {}                              # image index -> (bytes, mimeType)

    def bv(self, i):
        v = self.j['bufferViews'][i]
        o = v.get('byteOffset', 0)
        return self.b[o:o + v['byteLength']]

    def raw(self, i):
        if i in self.new:
            return self.new[i]
        a = self.j['accessors'][i]
        t, n, c = CT[a['componentType']], NC[a['type']], a['count']
        out = np.zeros((c, n), t)
        if 'bufferView' in a:
            v = self.j['bufferViews'][a['bufferView']]
            o, st, sz = v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride', 0), n * t().nbytes
            if st and st != sz:
                out = np.stack([np.frombuffer(self.b, t, n, o + k * st) for k in range(c)])
            else:
                out = np.frombuffer(self.b, t, c * n, o).reshape(c, n).copy()
        if 'sparse' in a:
            q = a['sparse']
            iv, vv = self.j['bufferViews'][q['indices']['bufferView']], self.j['bufferViews'][q['values']['bufferView']]
            ix = np.frombuffer(self.b, CT[q['indices']['componentType']], q['count'],
                               iv.get('byteOffset', 0) + q['indices'].get('byteOffset', 0))
            out = out.copy()
            out[ix] = np.frombuffer(self.b, t, q['count'] * n,
                                    vv.get('byteOffset', 0) + q['values'].get('byteOffset', 0)).reshape(-1, n)
        return out

    def acc(self, i):
        x = self.raw(i)
        if self.j['accessors'][i].get('normalized') and i not in self.new:
            x = x.astype(np.float32) / np.iinfo(x.dtype).max
        return x

    def node(self, name):
        return next(i for i, n in enumerate(self.j['nodes']) if n.get('name') == name)

    def prim(self, name):
        return self.j['meshes'][self.j['nodes'][self.node(name)]['mesh']]['primitives'][0]

    def put(self, i, x):
        """Replace accessor i, or append when i is None. Returns the index."""
        if i is None:
            i = len(self.j['accessors'])
            self.j['accessors'].append({})
        self.new[i] = np.asarray(x)
        a = self.j['accessors'][i]
        a.pop('normalized', None)
        a['type'] = KIND[self.new[i].shape[1]]
        return i

    def put_image(self, i, data, mime='image/webp'):
        """Replace embedded image i with new compressed bytes."""
        self.new_img[i] = (bytes(data), mime)
        self.j['images'][i]['mimeType'] = mime

    def save(self, path):
        """Write only what the scene references: dead accessors and views are dropped."""
        j = json.loads(json.dumps(self.j))
        blob, views, accs, remap = bytearray(), [], [], {}

        def view(data, target=None):
            while len(blob) % 4:
                blob.append(0)
            views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data),
                          **({'target': target} if target else {})})
            blob.extend(data)
            return len(views) - 1

        def acc(i, target=None):
            if i in remap:
                return remap[i]
            x, old = self.raw(i), self.j['accessors'][i]
            pad = x
            if target == 34962 and (x.shape[1] * x.itemsize) % 4:      # vertex data is 4-byte aligned
                raise ValueError('unaligned vertex accessor')
            a = {'bufferView': view(pad.tobytes(), target), 'componentType': CODE[x.dtype],
                 'count': len(x), 'type': KIND[x.shape[1]]}
            if old.get('normalized') and i not in self.new:
                a['normalized'] = True
            if x.dtype == np.float32 and (target == 34962 and x.shape[1] == 3 or 'min' in old):
                a['min'], a['max'] = x.min(0).tolist(), x.max(0).tolist()
            accs.append(a)
            remap[i] = len(accs) - 1
            return remap[i]

        for m in j.get('meshes', []):
            for p in m['primitives']:
                p['attributes'] = {k: acc(v, 34962) for k, v in p['attributes'].items()}
                if 'indices' in p:
                    p['indices'] = acc(p['indices'], 34963)
                for t in p.get('targets', []):
                    for k in t:
                        t[k] = acc(t[k], 34962)
        for s in j.get('skins', []):
            s['inverseBindMatrices'] = acc(s['inverseBindMatrices'])
        for an in j.get('animations', []):
            for s in an['samplers']:
                s['input'], s['output'] = acc(s['input']), acc(s['output'])
        for idx, im in enumerate(j.get('images', [])):
            if idx in self.new_img:
                data, mime = self.new_img[idx]
                im['mimeType'] = mime
                im['bufferView'] = view(data)
            elif 'bufferView' in im:
                im['bufferView'] = view(self.bv(im['bufferView']))
        while len(blob) % 4:
            blob.append(0)
        j['bufferViews'], j['accessors'], j['buffers'] = views, accs, [{'byteLength': len(blob)}]
        head = json.dumps(j, separators=(',', ':')).encode()
        head += b' ' * (-len(head) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(head) + len(blob)))
            f.write(struct.pack('<II', len(head), 0x4E4F534A) + head)
            f.write(struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))

# Adapt the pinned audiojs SCNet export to short windows for mobile WebViews.
# Usage: python scripts/mobile-scnet.py path/to/scnet.int8.onnx
import sys, hashlib, onnx, numpy as np
from pathlib import Path
src = Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(src).hexdigest() == '98228931494151762a1c4ab1ec7899a894b1f81fd4a509921a9d2f9bacc50845'
model = onnx.load_from_string(src)
g = model.graph
n = 96
g.input[0].type.tensor_type.shape.dim[3].dim_value = n
phase = 2*np.pi*np.outer(np.arange(n//2+1),np.arange(n))/n
inverse = np.ones((n//2+1,1))*2
inverse[[0,-1]]=1
for t in g.initializer:
    a = onnx.numpy_helper.to_array(t)
    if a.dtype==np.int64:
        a=np.where(a==476,n,np.where(a==239,n//2+1,a))
    elif 476 in t.dims:
        a=(-np.sin(phase) if t.name in ('_71','_7d') else np.cos(phase))/np.sqrt(n)
        a=(a*inverse if t.dims[0]==239 else a.T).astype(np.float32)
    else:
        continue
    t.CopyFrom(onnx.numpy_helper.from_array(a,t.name))
onnx.checker.check_model(model)
dest=Path('public/models/scnet/scnet.int8.onnx')
onnx.save(model,dest)
print(hashlib.sha256(dest.read_bytes()).hexdigest())

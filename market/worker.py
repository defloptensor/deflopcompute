import os
import torch, reflop, json, sys, hashlib, time, subprocess, platform
from reflop.config import ClientConfig
torch.set_num_threads(3)
mps=torch.backends.mps.is_available()
if sys.argv[1]=='devices':
    rows=[dict(alias='cpu',label=platform.machine()+' CPU',kind='Local')]
    if mps:
        rows.insert(0,dict(alias='metal',label=subprocess.check_output(['sysctl','-n','machdep.cpu.brand_string'],text=True).strip()+' GPU',kind='Metal'))
    if torch.cuda.is_available():
        rows.insert(0,dict(alias='cuda',label=torch.cuda.get_device_name(),kind='CUDA'))
    for name,v in ClientConfig.load().servers.items():
        rows.append(dict(alias='pair/'+name,label=v.gpu_name or name,kind='deFLOP',fingerprint=v.fingerprint))
    if os.path.exists('private/modal.toml'):
        rows.append(dict(alias='modal',label='NVIDIA T4',kind='Modal cloud'))
    print(json.dumps(rows))
    exit()
p=json.loads(sys.argv[1])
a=p['alias']
dev=None if a=='modal' else reflop.device(server=a[5:]) if a.startswith('pair/') else torch.device('mps' if a=='metal' else a)
n=p['n']
torch.manual_seed(p['seed'])
x,w=torch.randn(n,n)/n**.5,torch.randn(n,n)/n**.5
if p.get('inputHash'):
    raw=open('private/'+p['inputHash']+'.input','rb').read()
    assert len(raw)==n*n*4 and hashlib.sha256(raw).hexdigest()==p['inputHash']
    x=torch.frombuffer(bytearray(raw),dtype=torch.float32).reshape(n,n)
    assert torch.isfinite(x).all() and x.abs().max()<=100
def op(x,w):
    y=x@w
    if p['op']=='attention': return torch.softmax(y,-1)@x
    if p['op']=='mlp': return torch.relu(y)@w
    return y
expected=op(x,w)
meta={'torch':str(torch.__version__)}
if a=='modal':
    from cloud import run_remote
    raw,elapsed,model,version=run_remote(x,w,n,p['op'],p['steps'])
    meta.update(hardware=model,torch=version)
    result=torch.frombuffer(bytearray(raw),dtype=torch.float32).reshape(n,n)
else:
    u,v=x.to(dev),w.to(dev)
    op(u,v).cpu()
    start=time.perf_counter_ns()
    for _ in range(p['steps']):
        result=op(u,v).cpu()
    elapsed=(time.perf_counter_ns()-start+999)//1000
diff=(result-expected).abs().max().item()
if not torch.allclose(result,expected,rtol=1e-3,atol=1e-4):
    raise ValueError('CPU comparison failed')
blob=result.contiguous().numpy().tobytes()
with open('private/'+p['id']+'.f32','xb') as f: f.write(blob)
print(json.dumps(dict(us=elapsed,matmulFlops=2*n**3*p['steps']*(1 if p['op']=='mm' else 2),maxError=diff,sha256=hashlib.sha256(blob).hexdigest(),sample=result[0,:5].tolist(),**meta)))

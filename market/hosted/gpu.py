"""One request, one isolated, fixed-program Modal sandbox. No stored cloud credentials."""
from http.server import BaseHTTPRequestHandler
import json, os, hmac, hashlib, base64, time
import modal

PROGRAM = """
import torch,json,sys,base64,time
n,steps,seed,mode=int(sys.argv[1]),int(sys.argv[2]),int(sys.argv[3]),sys.argv[4]
torch.backends.cuda.matmul.allow_tf32=False
state=seed+1
def matrix():
    global state
    z=[]
    for _ in range(n*n):
        state=(1664525*state+1013904223)&0xffffffff
        z.append((state/2147483648-1)*(3/n)**0.5)
    return torch.tensor(z,dtype=torch.float32,device='cuda').reshape(n,n)
x,w=matrix(),matrix()
def run():
    y=x@w
    if mode=='attention':return torch.softmax(y,-1)@x
    if mode=='mlp':return torch.relu(y)@w
    return y
run().cpu()
start=time.perf_counter_ns()
for _ in range(steps):out=run().cpu()
us=(time.perf_counter_ns()-start+999)//1000
print(json.dumps(dict(us=us,output=base64.b64encode(out.numpy().tobytes()).decode(),hardware=torch.cuda.get_device_name())))
"""

def authorized(value):
    try:
        body,mac=value.removeprefix('Bearer ').split('.')
        if not hmac.compare_digest(hmac.new(os.environ['DEFLOP_SECRET'].encode(),body.encode(),hashlib.sha256).hexdigest(),mac):
            return False
        claims=json.loads(base64.urlsafe_b64decode(body+'==='))
        return claims['type']=='session' and claims['exp']>time.time()*1000
    except Exception:
        return False

def provision(p):
    n,steps,seed,op=p['n'],p['steps'],p['seed'],p['op']
    if not (type(n)==int and n in (128,256,512) and type(steps)==int and steps in (1,10,50,100)
        and type(seed)==int and 0<=seed<2147483648 and op in ('mm','attention','mlp')
        and p.get('approved') is True and p['tokenId'].startswith('ak-') and p['secret'].startswith('as-')):
        return 400,dict(error='Check job options, billing approval and Modal token.')
    with modal.Client.from_credentials(p['tokenId'],p['secret']) as client:
        app=modal.App.lookup('deflop-compute',client=client,create_if_missing=True)
        image=modal.Image.from_registry('pytorch/pytorch:2.6.0-cuda12.4-cudnn9-runtime')
        box=modal.Sandbox.create(app=app,client=client,image=image,gpu='T4',timeout=150,block_network=True)
        try:
            task=box.exec('python','-c',PROGRAM,str(n),str(steps),str(seed),op,timeout=90)
            result=task.stdout.read()
            if task.wait()!=0: raise RuntimeError()
            return 200,json.loads(result)
        finally:
            box.terminate()

class handler(BaseHTTPRequestHandler):
    def answer(self,code,data):
        self.send_response(code)
        self.send_header('Content-Type','application/json')
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
    def do_GET(self):
        self.answer(200,dict(provider='Modal',device='T4',credentials='per-request',sdk=modal.__version__))
    def do_POST(self):
        if not authorized(self.headers.get('Authorization','')):
            return self.answer(401,dict(error='Please sign in again.'))
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<4096:raise ValueError()
            p=json.loads(self.rfile.read(size))
            code,result=provision(p)
        except Exception:
            code,result=502,dict(error='Modal could not finish this run. Check credentials, quota and sandbox activity in Modal before retrying.')
        self.answer(code,result)

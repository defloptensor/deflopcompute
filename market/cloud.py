"""Ephemeral Modal worker. Only two float32 arrays and bounded options cross the network."""
import modal

app = modal.App("reflop-tensor-job")
image = modal.Image.debian_slim(python_version="3.12").pip_install("torch==2.8.0", "numpy==2.2.6")

@app.function(image=image, gpu="T4", timeout=90, max_containers=1, retries=0, serialized=True)
def compute(xdata, wdata, n, op, steps):
    import time
    import torch
    assert n in (128,256,512,1024) and steps in (1,10,50,100)
    assert len(xdata)==len(wdata)==n*n*4 and op in ('mm','attention','mlp')
    torch.backends.cuda.matmul.allow_tf32=False
    def matrix(data):
        return torch.frombuffer(bytearray(data),dtype=torch.float32).reshape(n,n).cuda()
    x,w=matrix(xdata),matrix(wdata)
    def run():
        y=x@w
        if op=='attention': return torch.softmax(y,-1)@x
        if op=='mlp': return torch.relu(y)@w
        return y
    run().cpu()
    start=time.perf_counter_ns()
    for _ in range(steps):
        result=run().cpu()
    return result.numpy().tobytes(),(time.perf_counter_ns()-start+999)//1000,torch.cuda.get_device_name(),str(torch.__version__)

def run_remote(x,w,n,op,steps):
    with app.run():
        return compute.remote(x.numpy().tobytes(),w.numpy().tobytes(),n,op,steps)

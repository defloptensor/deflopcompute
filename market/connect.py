import sys, json, asyncio
async def login():
    from modal.client import _Client
    from modal.config import config
    from modal.token_flow import _TokenFlow, _set_token
    from urllib.parse import urlsplit
    server=config.get("server_url")
    async with _Client.anonymous(server) as client:
        flow=_TokenFlow(client)
        async with flow.start(expires_in_seconds=86400) as (_,url,code):
            parsed=urlsplit(url)
            assert parsed.scheme=='https' and parsed.hostname in ('modal.com','www.modal.com')
            print(json.dumps(dict(url=url,code=code)),flush=True)
            result=await flow.finish()
            while result is None:
                result=await flow.finish()
    await _set_token(result.token_id,result.token_secret,profile="compute",activate=True,verify=True,server_url=server)

if sys.argv[1]=='login':
    asyncio.run(login())
else:
    from reflop.client import decode_invite,pair,apb
    code=sys.stdin.read().strip()
    if decode_invite(code).transport!=apb.TRANSPORT_TLS:
        raise ValueError("TLS only")
    pair(code)

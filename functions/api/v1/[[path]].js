const previewOrigin = 'https://agent-bss-ogled.mvp-bss.pages.dev';
const forwarded = ['accept','content-type','origin','if-match','if-none-match','idempotency-key','cf-access-jwt-assertion'];
const upstreamRedirectStatuses = new Set([301,302,303,307,308]);

function failure(status,code,message){
  return Response.json({code,message},{status,headers:{'cache-control':'no-store, private'}});
}

export async function forwardPreviewApi({request,env,next},retrieve){
  const incoming=new URL(request.url);
  if(incoming.origin!==previewOrigin||!env.BSS_PREVIEW_API_ORIGIN)return next();
  if(!request.headers.has('cf-access-jwt-assertion')){
    return failure(403,'FORBIDDEN','Ogledni API traži odobreni Cloudflare pristup.');
  }
  try{
    const api=new URL(env.BSS_PREVIEW_API_ORIGIN);
    if(api.protocol!=='https:'||!/^([a-z0-9-]+\.trycloudflare\.com|bss-ogled-[a-z0-9-]+\.onrender\.com)$/.test(api.hostname)||
      api.pathname!=='/'||api.search||api.hash||api.username||api.password||api.port){
      return failure(503,'UNAVAILABLE','Ogledni API još nije spreman.');
    }
    api.pathname=incoming.pathname;
    api.search=incoming.search;
    const headers=new Headers();
    for(const name of forwarded){
      const value=request.headers.get(name);
      if(value!==null)headers.set(name,value);
    }
    const appCookies=(request.headers.get('cookie')||'').split(';').map(value=>value.trim())
      .filter(value=>/^(bss_session|bss_refresh)=/.test(value));
    if(appCookies.length)headers.set('cookie',appCookies.join('; '));
    const response=await retrieve(api,{method:request.method,headers,body:request.body,redirect:'manual',cache:'no-store'});
    if(upstreamRedirectStatuses.has(response.status)){
      throw new Error('Unexpected redirect from the preview API');
    }
    const responseHeaders=new Headers(response.headers);
    responseHeaders.set('cache-control','no-store, private');
    return new Response(response.body,{status:response.status,headers:responseHeaders});
  }catch{
    return failure(502,'UNAVAILABLE','Veza s oglednim API-jem trenutno nije dostupna.');
  }
}

export const onRequest=context=>forwardPreviewApi(context,fetch);

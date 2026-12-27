import proxy from './lucid-proxy.mjs'
export const config={
 path:['/api/lucid/config','/api/lucid/prepare'],
 rateLimit:{windowLimit:12,windowSize:60,aggregateBy:['ip','domain']}
}
export default (request,context)=>{
 if(!config.path.includes(new URL(request.url).pathname))return new Response(null,{status:404})
 return proxy(request,context)
}

// This optional server-to-server ticket never travels through the user device.
// The client label comes from the platform connection, never from request headers.
import {createHmac} from 'node:crypto'
export function upstreamCredential(secret,ip,route,body,now=Date.now()) {
  if (typeof secret!=='string'||secret.length<32||typeof ip!=='string'||!ip||ip.length>128)throw Error('gateway configuration')
  const mac=s=>createHmac('sha256',secret).update(s).digest('hex')
  const label=mac('lucid-ip-v1\n'+new Date(now).toISOString().slice(0,10)+'\n'+ip)
  const stamp=Math.floor(now/1000)
  const sig=mac(['lucid-v1',stamp,label,route,body].join('\n'))
  return 'LUCID-v1 '+stamp+'.'+label+'.'+sig
}

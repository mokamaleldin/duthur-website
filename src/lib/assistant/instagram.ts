import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serviceClient } from './server';

export function verifySignature(body: string, signature: string | null, secret: string) {
  const expected = Buffer.from('sha256='+createHmac('sha256',secret).update(body).digest('hex'));
  const actual = Buffer.from(signature || '');
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}

export async function sendReply(id: string, text: string) {
  const db = serviceClient();
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token) throw new Error('Instagram credentials not configured');
  const cutoff = new Date(Date.now()-24*60*60*1000).toISOString();
  const {data:message,error}=await db.from('assistant_messages').update({status:'sending',reply:text}).eq('id',id).in('status',['pending','review']).gt('received_at',cutoff).select('id,sender_id').maybeSingle();
  if(error||!message) throw new Error('Message already handled or outside the 24-hour window');
  // Do not retry ambiguous sends automatically; the operator must check Instagram.
  try {
    const response = await fetch(`https://graph.instagram.com/${version}/${account}/messages`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({recipient:{id:message.sender_id},message:{text}}),signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw new Error('Instagram rejected or did not confirm the send');
    const {error:saveError}=await db.from('assistant_messages').update({status:'sent',replied_at:new Date().toISOString()}).eq('id',id);
    if(saveError) throw new Error('Send status could not be saved');
  }catch{
    await db.from('assistant_messages').update({status:'uncertain'}).eq('id',id);
    throw new Error('Delivery not confirmed. Check Instagram before sending again.');
  }
}

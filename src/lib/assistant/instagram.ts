import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serviceClient } from './server';
import { ruleReply } from './rules';
import { getCatalog } from './agent';

export function verifySignature(body: string, signature: string | null, secret: string) {
  const expected = Buffer.from('sha256='+createHmac('sha256',secret).update(body).digest('hex'));
  const actual = Buffer.from(signature || '');
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}

export async function sendReply(id: string, text: string, automatic=false) {
  const db = serviceClient();
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token) throw new Error('Instagram credentials not configured');
  const {data:target,error:targetError}=await db.from('assistant_messages').select('sender_id,received_at').eq('id',id).maybeSingle();
  if(targetError||!target)throw new Error('Conversation not found');
  const {data:latest,error:latestError}=await db.from('assistant_messages').select('id,status').eq('sender_id',target.sender_id).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(latestError||latest?.id!==id)throw new Error('A newer message arrived. Refresh the conversation before replying.');
  if(automatic&&latest.status!=='pending')throw new Error('Conversation requires manual review');
  const cutoff = new Date(Date.now()-24*60*60*1000).toISOString();
  const {data:message,error}=await db.from('assistant_messages').update({status:'sending',reply:text}).eq('id',id).in('status',automatic?['pending']:['pending','review']).gt('received_at',cutoff).select('id,sender_id').maybeSingle();
  if(error||!message) throw new Error('Message already handled or outside the 24-hour window');
  // Do not retry ambiguous sends automatically; the operator must check Instagram.
  try {
    const response = await fetch(`https://graph.facebook.com/${version}/${account}/messages`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({recipient:{id:message.sender_id},message:{text}}),signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw new Error('Instagram rejected or did not confirm the send');
    const receipt=await response.json();
    if(typeof receipt.message_id!=='string'||!receipt.message_id)throw new Error('Instagram did not return a message receipt');
    const {error:saveError}=await db.from('assistant_messages').update({status:'sent',replied_at:new Date().toISOString()}).eq('id',id);
    if(saveError) throw new Error('Send status could not be saved');
  }catch{
    await db.from('assistant_messages').update({status:'uncertain'}).eq('id',id);
    throw new Error('Delivery not confirmed. Check Instagram before sending again.');
  }
}

type GraphMessage = {id?: string; created_time?: string; from?: {id?: string}; to?: {data?: {id?: string}[]}; message?: string};

// Fallback for an administrator when webhook delivery is unavailable.
// Import the open inbound sequence. Only newly observed, recent single-message
// conversations may auto-reply during an authenticated dashboard polling session.
export async function syncInstagramInbox(freshSince?: number) {
  const db=serviceClient();
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if(!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token) throw new Error('Instagram credentials not configured');
  const {data:settings,error:settingsError}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq,faq').eq('id',true).single();
  if(settingsError||!settings)throw new Error('Assistant settings could not be loaded');
  const url=new URL(`https://graph.facebook.com/${version}/${account}/conversations`);
  url.searchParams.set('platform','instagram');
  url.searchParams.set('limit','10');
  url.searchParams.set('fields','id,updated_time,messages.limit(10){id,created_time,from,to,message}');
  const res=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw new Error('Instagram could not return conversations. Check permissions and token.');
  const payload=await res.json() as {data?:{messages?:{data?:GraphMessage[]}}[]};
  if(!Array.isArray(payload.data))throw new Error('Unexpected response from Instagram');
  const catalog=await getCatalog(db);
  const now=Date.now();
  const cutoff=typeof freshSince==='number'?Math.max(now-120000,Math.min(freshSince,now)):now;
  const candidates=new Map<string,string>();
  const rows=payload.data.slice(0,10).flatMap(conversation=>{
    const open:GraphMessage[]=[];
    for(const m of (conversation.messages?.data||[]).slice(0,10)){
      if(m.from?.id===account)break;
      const time=Date.parse(m.created_time||'');
      if(!m.id||!m.from?.id||!/^\d+$/.test(m.from.id)||!m.to?.data?.some(r=>r.id===account)||!Number.isFinite(time)||time<now-24*60*60*1000||time>now+60000)continue;
      open.push(m);
    }
    return open.map(m=>{
      const draft=open.length===1&&typeof m.message==='string'?ruleReply(m.message,catalog,settings.faq||[]):null;
      if(settings.auto_rules&&draft?.autoSafe&&Date.parse(m.created_time!)>=cutoff&&freshSince!==undefined)candidates.set(m.id!,draft.text);
      return {external_id:m.id!,sender_id:m.from!.id!,received_at:new Date(m.created_time!).toISOString(),body:typeof m.message==='string'?m.message.slice(0,2000):'[Media or unsupported message]',status:draft?.autoSafe?'pending':'review'};
    });
  });
  if(!rows.length)return {imported:0,checked:payload.data.length};
  const {data,error}=await db.from('assistant_messages').upsert(rows,{onConflict:'external_id',ignoreDuplicates:true}).select('id,external_id');
  if(error)throw new Error('Could not save messages to the inbox.');
  // Only the process that inserted a new message can send it; the webhook uses the same unique ID.
  const eligible=(data||[]).filter(m=>candidates.has(m.external_id)).slice(0,3);
  let sent=0;
  await Promise.all(eligible.map(async m=>{
    try{
      const {data:current}=await db.from('assistant_settings').select('auto_rules').eq('id',true).single();
      if(!current?.auto_rules)return;
      await sendReply(m.id,candidates.get(m.external_id)!,true);
      sent++;
    }catch{console.warn('Instagram dashboard sync: automatic send not confirmed');}
  }));
  return {imported:data?.length||0,checked:payload.data.length,sent};
}

// Read-only preview: outbound brand text only, limited to recent conversations.
export async function readInstagramReplyExamples(): Promise<string[]> {
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if(!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token)throw new Error('Instagram credentials not configured');
  const url=new URL(`https://graph.facebook.com/${version}/${account}/conversations`);
  url.searchParams.set('platform','instagram');
  url.searchParams.set('limit','10');
  url.searchParams.set('fields','id,messages.limit(10){id,created_time,from,message}');
  const response=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error('Instagram could not return reply examples');
  const payload=await response.json() as {data?:{messages?:{data?:GraphMessage[]}}[]};
  if(!Array.isArray(payload.data))throw new Error('Unexpected response from Instagram');
  return [...new Set(payload.data.slice(0,10).flatMap(c=>(c.messages?.data||[]).slice(0,10)).filter(m=>m.from?.id===account&&typeof m.message==='string'&&m.message.trim()).map(m=>m.message!.trim().slice(0,1000)))].slice(0,20);
}

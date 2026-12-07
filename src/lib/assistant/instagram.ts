import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serviceClient } from './server';
import { groupRuleReply, needsHuman, privateOrUnsupported, handoffReply, routineFallback, formatCustomerReply, type CatalogProduct, type Faq } from './rules';
import { getCatalog, answerConversation } from './agent';

export function verifySignature(body: string, signature: string | null, secret: string) {
  const expected = Buffer.from('sha256='+createHmac('sha256',secret).update(body).digest('hex'));
  const actual = Buffer.from(signature || '');
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}

export async function sendReply(id: string, text: string, automatic=false, handoff=false) {
  if(automatic)text=formatCustomerReply(text);
  const db = serviceClient();
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token) throw new Error('Instagram credentials not configured');
  const {data:target,error:targetError}=await db.from('assistant_messages').select('sender_id,received_at').eq('id',id).maybeSingle();
  if(targetError||!target)throw new Error('Conversation not found');
  const {data:latest,error:latestError}=await db.from('assistant_messages').select('id,status,followup_replies,replied_at').eq('sender_id',target.sender_id).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(latestError||latest?.id!==id)throw new Error('A newer message arrived. Refresh the conversation before replying.');
  if(automatic&&latest.status!=='pending')throw new Error('Conversation requires manual review');
  const cutoff = new Date(Date.now()-24*60*60*1000).toISOString();
  const followup=latest.status==='sent'||Boolean(latest.replied_at);
  if(!['pending','review','sent'].includes(latest.status))throw new Error('Check previous delivery in Instagram before sending again.');
  const {data:message,error}=await db.from('assistant_messages').update(followup?{status:'sending'}:{status:'sending',reply:text}).eq('id',id).eq('status',latest.status).gt('received_at',cutoff).select('id,sender_id').maybeSingle();
  if(error||!message) throw new Error('Message already handled or outside the 24-hour window');
  // Do not retry ambiguous sends automatically; the operator must check Instagram.
  try {
    const response = await fetch(`https://graph.facebook.com/${version}/${account}/messages`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({recipient:{id:message.sender_id},message:{text}}),signal:AbortSignal.timeout(10000)});
    if(!response.ok){
      const failure=await response.json().catch(()=>null);
      console.warn('Instagram send rejected',{http:response.status,code:failure?.error?.code,subcode:failure?.error?.error_subcode});
      throw new Error('Instagram rejected or did not confirm the send');
    }
    const receipt=await response.json();
    if(typeof receipt.message_id!=='string'||!receipt.message_id)throw new Error('Instagram did not return a message receipt');
    const {error:saveError}=await db.from('assistant_messages').update(followup?{status:handoff?'review':'sent',followup_replies:[...(Array.isArray(latest.followup_replies)?latest.followup_replies:[]),{text,replied_at:new Date().toISOString()}]}:{status:handoff?'review':'sent',replied_at:new Date().toISOString()}).eq('id',id);
    if(saveError) throw new Error('Send status could not be saved');
  }catch{
    await db.from('assistant_messages').update(followup?{status:'uncertain',followup_replies:[...(Array.isArray(latest.followup_replies)?latest.followup_replies:[]),{text,replied_at:new Date().toISOString(),uncertain:true}]}:{status:'uncertain'}).eq('id',id);
    throw new Error('Delivery not confirmed. Check Instagram before sending again.');
  }
}

type AutoSettings={auto_rules:boolean;auto_ai_faq:boolean;faq:Faq[]};
// One safe decision per newly observed conversation turn, shared by both ingestion paths.
export async function processAutomaticThread(sender:string,id:string,catalog:CatalogProduct[],settings:AutoSettings,cutoff:number){
  const db=serviceClient();
  const {data:history,error}=await db.from('assistant_messages').select('id,status,body,received_at,replied_at,reply').eq('sender_id',sender).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(20);
  if(error||history?.[0]?.id!==id||history[0].status!=='pending')return false;
  const open=[];for(const row of history){
    // A delivered reply closes the previous turn, not the entire conversation.
    if(row.status==='sent'||row.replied_at)break;
    if(Date.parse(row.received_at)<cutoff)break;
    if(row.status==='review'&&needsHuman(row.body)&&open.length>0)break;
    open.push(row);
  }
  if(open.some(row=>!['pending','review'].includes(row.status)||row.replied_at||Date.parse(row.received_at)<cutoff)){
    await db.from('assistant_messages').update({status:'review'}).eq('id',id).eq('status','pending');return false;
  }
  if(!open.length)return false;
  const bodies=open.map(row=>row.body).reverse();
  const context=history.slice(open.length,open.length+5).reverse().flatMap(row=>[row.body,row.reply||'']).filter(Boolean);
  const message=bodies.join('\n');
  const {data:current}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq').eq('id',true).single();
  if(!current?.auto_rules&&!current?.auto_ai_faq)return false;
  const human=bodies.some(needsHuman);
  const draft=human?null:groupRuleReply(bodies,catalog,settings.faq||[]);
  if(draft?.autoSafe&&current.auto_rules){await sendReply(id,draft.text,true);return true;}
  if(current.auto_ai_faq){
    const approved=await answerConversation(db,message,catalog,settings.faq||[],context);
    if(approved?.autoSafe){await sendReply(id,approved.text,true,Boolean(approved.handoff||human));return true;}
  }
  if(human&&current.auto_rules){await sendReply(id,handoffReply(message),true,true);return true;}
  // Retry a transient model outage briefly, then give a useful factual reply rather than silently dropping it.
  if(current.auto_ai_faq&&Date.now()-Date.parse(history[0].received_at)<2*60_000){
    console.warn('Instagram automatic answer unavailable; pending for retry');return false;
  }
  if(current.auto_ai_faq&&!human){
    const fallback=routineFallback(message,catalog,settings.faq||[],context);
    await sendReply(id,fallback.text,true);return true;
  }
  await db.from('assistant_messages').update({status:'review'}).eq('id',id).eq('status','pending');return false;
}

type GraphMessage = {id?: string; created_time?: string; from?: {id?: string}; to?: {data?: {id?: string}[]}; message?: string};

// Server-side fallback when webhook delivery is unavailable.
// Import open inbound sequences; only newly observed, recent approved
// conversations may auto-reply during an authenticated sync.
export async function syncInstagramInbox(freshSince?: number) {
  const db=serviceClient();
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if(!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token) throw new Error('Instagram credentials not configured');
  const {data:settings,error:settingsError}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq,faq').eq('id',true).single();
  if(settingsError||!settings)throw new Error('Assistant settings could not be loaded');
  const url=new URL(`https://graph.facebook.com/${version}/${account}/conversations`);
  url.searchParams.set('platform','instagram');
  url.searchParams.set('limit','25');
  url.searchParams.set('fields','id,updated_time,messages.limit(12){id,created_time,from,to,message}');
  const res=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!res.ok){
    const failure=await res.json().catch(()=>null);
    console.warn('Instagram conversation API rejected',{http:res.status,code:failure?.error?.code,subcode:failure?.error?.error_subcode,type:failure?.error?.type,detail:typeof failure?.error?.message==='string'?failure.error.message.replace(/(?:EAA|IGAA|IGQV)[A-Za-z0-9_\-]+/g,'[redacted]').replace(/\b\d{8,}\b/g,'[id]').slice(0,350):undefined});
    throw new Error('Instagram could not return conversations. Check permissions and token.');
  }
  const payload=await res.json() as {data?:{messages?:{data?:GraphMessage[]}}[]};
  if(!Array.isArray(payload.data))throw new Error('Unexpected response from Instagram');
  const catalog=await getCatalog(db);
  const now=Date.now();
  const cutoff=typeof freshSince==='number'?Math.max(now-24*60*60_000,Math.min(freshSince,now)):now;
  const candidates=new Set<string>();
  const rows=payload.data.slice(0,25).flatMap(conversation=>{
    const open:GraphMessage[]=[];
    for(const m of (conversation.messages?.data||[]).slice(0,12)){
      if(m.from?.id===account)break;
      const time=Date.parse(m.created_time||'');
      if(!m.id||!m.from?.id||!/^\d+$/.test(m.from.id)||!m.to?.data?.some(r=>r.id===account)||!Number.isFinite(time)||time<now-24*60*60*1000||time>now+60000)continue;
      open.push(m);
    }
    const fresh=freshSince!==undefined&&open.length>0&&Date.parse(open[0].created_time!)>=cutoff;
    const quiet=freshSince!==undefined&&open.length>0&&now-Date.parse(open[0].created_time!)>=8000;
    return open.map((m,i)=>{
      if(i===0&&fresh&&quiet&&(settings.auto_rules||settings.auto_ai_faq))candidates.add(m.id!);
      return {external_id:m.id!,sender_id:m.from!.id!,received_at:new Date(m.created_time!).toISOString(),body:typeof m.message==='string'?m.message.slice(0,2000):'[Media or unsupported message]',status:fresh&&Date.parse(m.created_time!)>=cutoff?'pending':'review'};
    });
  });
  if(!rows.length)return {imported:0,checked:payload.data.length,sent:0};
  const {data,error}=await db.from('assistant_messages').upsert(rows,{onConflict:'external_id',ignoreDuplicates:true}).select('id,external_id,sender_id');
  if(error)throw new Error('Could not save messages to the inbox.');
  // Pick up pending messages already inserted by a webhook or by a prior poll during the quiet period.
  const {data:eligibleRows,error:eligibilityError}=candidates.size?await db.from('assistant_messages').select('id,external_id,sender_id,status,body,reply,replied_at').in('external_id',[...candidates]).in('status',['pending','review']).limit(25):{data:[],error:null};
  if(eligibilityError)throw new Error('Could not load pending messages');
  const eligible=eligibleRows||[];
  let sent=0;
  await Promise.all(eligible.map(async m=>{
    try{
      // Recover old unanswered routine turns only when Meta confirms they are still open.
      if(m.status==='review'){
        if(m.reply||m.replied_at||needsHuman(m.body)||!settings.auto_ai_faq)return;
        const {data:requeued}=await db.from('assistant_messages').update({status:'pending'}).eq('id',m.id).eq('status','review').is('reply',null).is('replied_at',null).select('id').maybeSingle();
        if(!requeued)return;
      }
      if(await processAutomaticThread(m.sender_id,m.id,catalog,settings,now-24*60*60_000))sent++;
    }catch{console.warn('Instagram inbox sync: automatic send not confirmed');}
  }));
  console.info('Instagram inbox sync: completed',{imported:data?.length||0,checked:payload.data.length,sent});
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

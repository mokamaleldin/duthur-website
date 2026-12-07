import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serviceClient } from './server';
import { groupRuleReply, needsHuman, privateOrUnsupported, handoffReply, routineFallback, formatCustomerReply, type CatalogProduct, type Faq } from './rules';
import { getCatalog, answerConversation } from './agent';
import { planSalesTurn, referralProduct, parseReferral, salesRule, salesFallback, type GraphMessage, type SalesTurn } from './sales';

export function verifySignature(body: string, signature: string | null, secret: string) {
  const expected = Buffer.from('sha256='+createHmac('sha256',secret).update(body).digest('hex'));
  const actual = Buffer.from(signature || '');
  return actual.length===expected.length && timingSafeEqual(actual,expected);
}

export async function sendReply(id: string, text: string, automatic=false, handoff=false, verifiedThread?:{id:string;latestId:string}) {
  if(automatic)text=formatCustomerReply(text);
  const db = serviceClient();
  const version=process.env.INSTAGRAM_GRAPH_VERSION, account=process.env.INSTAGRAM_ACCOUNT_ID, token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!version || !/^v\d+\.\d+$/.test(version) || !account || !/^\d+$/.test(account) || !token) throw new Error('Instagram credentials not configured');
  const {data:target,error:targetError}=await db.from('assistant_messages').select('sender_id,received_at,external_id').eq('id',id).maybeSingle();
  if(targetError||!target)throw new Error('Conversation not found');
  const {data:latest,error:latestError}=await db.from('assistant_messages').select('id,status,followup_replies,replied_at').eq('sender_id',target.sender_id).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(latestError||latest?.id!==id)throw new Error('A newer message arrived. Refresh the conversation before replying.');
  if(automatic&&latest.status!=='pending')throw new Error('Conversation requires manual review');
  const cutoff = new Date(Date.now()-24*60*60*1000).toISOString();
  const followup=latest.status==='sent'||Boolean(latest.replied_at);
  if(!['pending','review','sent'].includes(latest.status))throw new Error('Check previous delivery in Instagram before sending again.');
  const {data:message,error}=await db.from('assistant_messages').update(followup?{status:'sending'}:{status:'sending',reply:text}).eq('id',id).eq('status',latest.status).gt('received_at',cutoff).select('id,sender_id').maybeSingle();
  if(error||!message) throw new Error('Message already handled or outside the 24-hour window');
  // Verify authoritative Meta state immediately before sending. An answer by Meta or a human wins.
  if(automatic&&verifiedThread){
    try{
      const snapshot=await readGraphThread(verifiedThread.id,target.sender_id);
      const turn=planSalesTurn(snapshot,account,target.sender_id);
      if(!turn||turn.latestId!==verifiedThread.latestId)throw new Error('Thread changed');
    }catch{
      // No POST has occurred; release the claim safely for the next sync.
      await db.from('assistant_messages').update({status:'pending',reply:null}).eq('id',id).eq('status','sending');
      throw new Error('Instagram conversation changed before send');
    }
  }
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
type GraphThread={id?:string;messages?:{data?:GraphMessage[]}};
function graphConfig(){
  const version=process.env.INSTAGRAM_GRAPH_VERSION,account=process.env.INSTAGRAM_ACCOUNT_ID,token=process.env.INSTAGRAM_ACCESS_TOKEN;
  if(!version||!/^v\d+\.\d+$/.test(version)||!account||!/^\d+$/.test(account)||!token)throw new Error('Instagram credentials not configured');
  return {version,account,token};
}
async function graphJson(path:string,params:Record<string,string>){
  const {version,token}=graphConfig();
  const url=new URL('https://graph.facebook.com/'+version+'/'+encodeURIComponent(path.split('/')[0])+(path.includes('/')?'/'+path.split('/')[1]:''));
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
  const response=await fetch(url,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!response.ok){const failure=await response.json().catch(()=>null);console.warn('Instagram read rejected',{http:response.status,code:failure?.error?.code,subcode:failure?.error?.error_subcode});throw new Error('Instagram could not return conversations. Check permissions and token.');}
  return response.json();
}
const messageFields='messages.limit(20){id,created_time,from,to,message}';
async function readGraphThread(id:string,sender?:string):Promise<GraphMessage[]>{
  if(!id||id.length>200)throw new Error('Invalid conversation');
  try{const data=await graphJson(id,{fields:messageFields});if(Array.isArray(data.messages?.data))return data.messages.data;}catch{/* Try the account-scoped conversation list. */}
  const match=(await readGraphThreads(sender,sender?1:3)).find(t=>t.id===id);
  if(!Array.isArray(match?.messages?.data))throw new Error('Unexpected response from Instagram');
  return match.messages.data;
}
async function readGraphThreads(sender?:string,maxPages=3):Promise<GraphThread[]>{
  const {account}=graphConfig();
  const out:GraphThread[]=[];let after:string|undefined;
  for(let page=0;page<maxPages;page++){
    const result=await graphJson(account+'/conversations',{platform:'instagram',limit:'25',fields:'id,updated_time,'+messageFields,...(sender?{user_id:sender}:{}),...(after?{after}:{})});
    if(!Array.isArray(result.data))throw new Error('Unexpected response from Instagram');
    out.push(...result.data);
    const next=result.paging?.next&&result.paging?.cursors?.after;
    if(sender||typeof next!=='string'||next===after||!result.data.length)break;after=next;
  }
  return out;
}
export async function recordSalesReferral(sender:string,event:unknown,timestamp:number){
  const referral=parseReferral(event);
  if(!referral||!/^\d+$/.test(sender)||!Number.isFinite(timestamp)||timestamp>Date.now()+60000||timestamp<Date.now()-7*86400_000)return;
  const db=serviceClient(),time=new Date(timestamp).toISOString();
  const row={sender_id:sender,ad_id:referral.adId,hint:referral.hint,referred_at:time};
  const {error}=await db.from('assistant_sales_referrals').upsert(row,{onConflict:'sender_id',ignoreDuplicates:true});
  if(error){console.warn('Instagram referral could not be stored');return;}
  // An older webhook retry cannot replace a newer referral.
  await db.from('assistant_sales_referrals').update(row).eq('sender_id',sender).lt('referred_at',time);
}
async function resolvedAdProduct(sender:string,catalog:CatalogProduct[]){
  const db=serviceClient();
  const {data}=await db.from('assistant_sales_referrals').select('ad_id,hint').eq('sender_id',sender).gt('referred_at',new Date(Date.now()-7*86400_000).toISOString()).maybeSingle();
  if(!data)return null;
  const known=referralProduct(data.hint||'',catalog);
  if(known)return known;
  // Metadata may contain an opaque ad ID only. Read the ad name if authorized; never invent a mapping.
  if(typeof data.ad_id==='string'&&/^\d{5,30}$/.test(data.ad_id)){
    try{const ad=await graphJson(data.ad_id,{fields:'name,creative{title,body}'});return referralProduct([ad.name,ad.creative?.title,ad.creative?.body].filter(x=>typeof x==='string').join(' '),catalog)||'__unknown_ad__';}catch{/* Marketing API permission is optional. */}
  }
  return '__unknown_ad__';
}
export async function chooseSalesReply(db:ReturnType<typeof serviceClient>,bodies:string[],catalog:CatalogProduct[],settings:AutoSettings,context:string[],adProduct:string|null,allowFallback=false){
  const message=bodies.join('\n'),human=bodies.some(needsHuman);
  const rule=settings.auto_rules?salesRule(bodies,catalog,settings.faq||[],context,adProduct):null;
  if(rule?.autoSafe)return rule;
  if(settings.auto_ai_faq){
    const answer=await answerConversation(db,message,catalog,settings.faq||[],context,undefined,adProduct);
    if(answer?.autoSafe)return {...answer,handoff:Boolean(answer.handoff||human)};
  }
  if(human&&settings.auto_rules)return {text:handoffReply(message),source:'rule' as const,autoSafe:true,handoff:true};
  if(allowFallback&&(settings.auto_ai_faq||settings.auto_rules)&&!human)return salesFallback(message,catalog,settings.faq||[],context,adProduct);
  return null;
}
// Graph snapshot is required; database history alone cannot distinguish an already answered Meta conversation.
export async function processAutomaticThread(sender:string,id:string,catalog:CatalogProduct[],settings:AutoSettings,cutoff:number,turn?:SalesTurn,threadId?:string){
  if(!turn||!threadId||turn.sender!==sender||turn.latestTime<cutoff||Date.now()-turn.latestTime<8000)return false;
  const db=serviceClient();
  const {data:latest,error}=await db.from('assistant_messages').select('id,external_id,status').eq('sender_id',sender).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle();
  if(error||latest?.id!==id||latest.external_id!==turn.latestId||latest.status!=='pending')return false;
  const {data:current}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq').eq('id',true).single();
  if(!current?.auto_rules&&!current?.auto_ai_faq)return false;
  const adProduct=await resolvedAdProduct(sender,catalog);
  const draft=await chooseSalesReply(db,turn.bodies,catalog,{...settings,...current},turn.context,adProduct,Date.now()-turn.latestTime>=2*60_000);
  if(!draft?.autoSafe)return false;
  await sendReply(id,draft.text,true,Boolean(draft.handoff),{id:threadId,latestId:turn.latestId});
  return true;
}
export async function checkSalesGraph(){
  const threads=await readGraphThreads(undefined,1);
  const thread=threads.find(t=>typeof t.id==='string');
  if(!thread?.id)return {ok:true,checked:0,threadReadable:false};
  const messages=await readGraphThread(thread.id);
  const {account}=graphConfig();
  const eligible=threads.filter(t=>planSalesTurn(t.messages?.data||[],account)).length;
  return {ok:true,checked:threads.length,threadReadable:true,messages:messages.length,eligible,participantShape:messages.filter(m=>m.from?.id&&m.to?.data?.length).length};
}
export async function syncInstagramInbox(freshSince?:number,sender?:string) {
  const db=serviceClient(),{account}=graphConfig();
  const {data:settings,error:settingsError}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq,faq').eq('id',true).single();
  if(settingsError||!settings)throw new Error('Assistant settings could not be loaded');
  const threads=await readGraphThreads(sender,sender?1:3);
  const catalog=await getCatalog(db),now=Date.now(),cutoff=typeof freshSince==='number'?Math.max(now-24*60*60_000,Math.min(freshSince,now)):now;
  const candidates=new Map<string,{turn:SalesTurn;threadId:string}>();
  const rows:{external_id:string;sender_id:string;received_at:string;body:string;status:string}[]=[];
  const answered:{externalId:string;sender:string;reply:string;at:string}[]=[];
  for(const conversation of threads){
    const ms=conversation.messages?.data||[];
    if(!conversation.id)continue;
    const sorted=[...ms].filter(m=>m.id&&Number.isFinite(Date.parse(m.created_time||''))).sort((a,b)=>Date.parse(b.created_time!)-Date.parse(a.created_time!));
    // If the latest message is outbound, close the matching inbound if it was still pending.
    if(sorted[0]?.from?.id===account){
      const outbound=sorted[0],inbound=sorted.find(m=>m.from?.id!==account);
      if(inbound?.id&&inbound.from?.id&&inbound.to?.data?.some(t=>t.id===account)&&outbound.to?.data?.some(t=>t.id===inbound.from?.id)&&(!sender||sender===inbound.from.id)&&typeof outbound.message==='string'&&outbound.message.trim()){
        answered.push({externalId:inbound.id,sender:inbound.from.id,reply:outbound.message.slice(0,1800),at:outbound.created_time!});
      }
      continue;
    }
    const turn=planSalesTurn(ms,account,sender);
    if(!turn||turn.latestTime<now-24*60*60_000||turn.latestTime>now+60000)continue;
    const fresh=freshSince!==undefined&&turn.latestTime>=cutoff;
    if(fresh&&now-turn.latestTime>=8000&&(settings.auto_rules||settings.auto_ai_faq))candidates.set(turn.latestId,{turn,threadId:conversation.id});
    for(const m of sorted){
      if(m.from?.id===account)break;
      const time=Date.parse(m.created_time!);
      if(m.from?.id!==turn.sender||time<now-24*60*60_000||time>now+60000)continue;
      rows.push({external_id:m.id!,sender_id:turn.sender,received_at:new Date(time).toISOString(),body:typeof m.message==='string'&&m.message.trim()?m.message.slice(0,2000):'[Media or unsupported message]',status:fresh&&time>=cutoff?'pending':'review'});
    }
  }
  // Meta/human replies are observed, not sent, and only update the matching unanswered row.
  await Promise.all(answered.map(a=>db.from('assistant_messages').update({status:'sent',reply:a.reply,replied_at:a.at}).eq('sender_id',a.sender).eq('external_id',a.externalId).in('status',['pending','review']).is('replied_at',null).is('reply',null)));
  if(!rows.length)return {imported:0,checked:threads.length,sent:0};
  const {data,error}=await db.from('assistant_messages').upsert([...new Map(rows.map(r=>[r.external_id,r])).values()],{onConflict:'external_id',ignoreDuplicates:true}).select('id,external_id,sender_id');
  if(error)throw new Error('Could not save messages to the inbox.');
  const {data:eligibleRows,error:eligibilityError}=candidates.size?await db.from('assistant_messages').select('id,external_id,sender_id,status,body,reply,replied_at').in('external_id',[...candidates.keys()]).in('status',['pending','review']).order('received_at',{ascending:true}).limit(12):{data:[],error:null};
  if(eligibilityError)throw new Error('Could not load pending messages');
  let sent=0;
  await Promise.all((eligibleRows||[]).map(async m=>{
    const item=candidates.get(m.external_id);if(!item)return;
    try{
      if(m.status==='review'){
        if(m.reply||m.replied_at||needsHuman(m.body)||!settings.auto_ai_faq)return;
        const {data:requeued}=await db.from('assistant_messages').update({status:'pending'}).eq('id',m.id).eq('status','review').is('reply',null).is('replied_at',null).select('id').maybeSingle();
        if(!requeued)return;
      }
      if(await processAutomaticThread(m.sender_id,m.id,catalog,settings,cutoff,item.turn,item.threadId))sent++;
    }catch{console.warn('Instagram inbox sync: automatic send not confirmed');}
  }));
  console.info('Instagram inbox sync: completed',{imported:data?.length||0,checked:threads.length,sent});
  return {imported:data?.length||0,checked:threads.length,sent};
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

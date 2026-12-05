import { after } from 'next/server';
import { verifySignature, sendReply } from '@/lib/assistant/instagram';
import { serviceClient } from '@/lib/assistant/server';
import { getCatalog, matchApprovedFaq } from '@/lib/assistant/agent';
import { ruleReply, needsHuman } from '@/lib/assistant/rules';

export const runtime = 'nodejs';
export const maxDuration = 30;
export async function GET(request:Request) {
  const p=new URL(request.url).searchParams, token=process.env.INSTAGRAM_VERIFY_TOKEN;
  if(token && p.get('hub.mode')==='subscribe' && p.get('hub.verify_token')===token) return new Response(p.get('hub.challenge')||'');
  return new Response('Forbidden',{status:403});
}
export async function POST(request:Request) {
  const secret=process.env.INSTAGRAM_APP_SECRET, account=process.env.INSTAGRAM_ACCOUNT_ID;
  if(!secret||!account){console.warn('Instagram webhook: credentials missing');return new Response('Not configured',{status:503});}
  const raw=await request.text();
  if(Buffer.byteLength(raw)>1024*1024) return new Response('Too large',{status:413});
  if(!verifySignature(raw,request.headers.get('x-hub-signature-256'),secret)){console.warn('Instagram webhook: signature rejected');return new Response('Forbidden',{status:403});}
  let payload;
  try {payload=JSON.parse(raw);} catch {return new Response('Invalid JSON',{status:400});}
  if(payload.object!=='instagram'){console.info('Instagram webhook: non-Instagram object ignored');return new Response('OK');}
  let matched=0,stored=0;
  console.info('Instagram webhook: verified delivery');
  try {
    const db=serviceClient();
    const senders=new Set<string>();
    for(const entry of Array.isArray(payload.entry)?payload.entry:[]){
      if(String(entry.id)!==account) continue;
      matched++;
      for(const event of Array.isArray(entry.messaging)?entry.messaging:[]){
        if(!event.message?.mid || event.message.is_echo || String(event.recipient?.id)!==account || !event.sender?.id) continue;
        const timestamp=Number(event.timestamp);
        if(!Number.isFinite(timestamp)||timestamp<=0||timestamp>Date.now()+60000) continue;
        const sender=String(event.sender.id);
        const body=typeof event.message.text==='string'?event.message.text.slice(0,2000):'[Media or unsupported message]';
        const {data,error}=await db.from('assistant_messages').upsert({external_id:String(event.message.mid),sender_id:sender,received_at:new Date(timestamp).toISOString(),body,status:typeof event.message.text!=='string'||needsHuman(body)?'review':'pending'},{onConflict:'external_id',ignoreDuplicates:true}).select('id').maybeSingle();
        if(error)throw error;
        if(data){stored++;senders.add(sender);}
      }
    }
    if(senders.size)after(async()=>{
      const {data:settings}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq,faq').eq('id',true).single();
      if(!settings)return;
      let catalog;
      try{catalog=await getCatalog(db);}catch{return;}
      for(const sender of senders){
        try{
          const {data:history}=await db.from('assistant_messages').select('id,body,status').eq('sender_id',sender).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(20);
          const latest=history?.[0];
          if(!latest||latest.status!=='pending')continue;
          // A previous unanswered handoff, multiple open questions, or unsupported intent stays with staff.
          const open=[];for(const m of history||[]){if(m.status==='sent')break;open.push(m);}
          const hardReview=open.some(m=>m.status==='review'||m.status==='uncertain'||needsHuman(m.body));
          if(hardReview||open.length>1){await db.from('assistant_messages').update({status:'review'}).eq('id',latest.id).eq('status','pending');continue;}
          const draft=ruleReply(latest.body,catalog,settings.faq||[]);
          if(draft?.autoSafe){if(settings.auto_rules)await sendReply(latest.id,draft.text,true);continue;}
          if(settings.auto_ai_faq){const approved=await matchApprovedFaq(latest.body,settings.faq||[]);if(approved?.autoSafe){await sendReply(latest.id,approved.text,true);continue;}}
          await db.from('assistant_messages').update({status:'review'}).eq('id',latest.id).eq('status','pending');
        }catch{/* retained for staff */}
      }
    });
    console.info('Instagram webhook: processed',{matched,stored});
    return new Response('OK');
  }catch{console.warn('Instagram webhook: persistence failed');return new Response('Temporary error',{status:503});}
}

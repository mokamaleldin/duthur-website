import { after } from 'next/server';
import { verifySignature, recordSalesReferral, syncInstagramInbox } from '@/lib/assistant/instagram';
import { serviceClient } from '@/lib/assistant/server';

export const runtime = 'nodejs';
export const maxDuration = 60;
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
        if(String(event.recipient?.id)!==account || !event.sender?.id || String(event.sender.id)===account || event.message?.is_echo || event.message?.is_self) continue;
        const timestamp=Number(event.timestamp);
        if(!Number.isFinite(timestamp)||timestamp<=0||timestamp>Date.now()+60000) continue;
        const sender=String(event.sender.id);
        await recordSalesReferral(sender,event,timestamp);
        if(!event.message?.mid)continue;
        const body=typeof event.message.text==='string'?event.message.text.slice(0,2000):'[Media or unsupported message]';
        const {data,error}=await db.from('assistant_messages').upsert({external_id:String(event.message.mid),sender_id:sender,received_at:new Date(timestamp).toISOString(),body,status:'pending'},{onConflict:'external_id',ignoreDuplicates:true}).select('id').maybeSingle();
        if(error)throw error;
        if(data){stored++;senders.add(sender);}
      }
    }
    if(senders.size)after(async()=>{
      // Wait for short consecutive DMs; the scheduled sync recovers anything still pending.
      await new Promise(resolve=>setTimeout(resolve,8000));
      // Each sender has an independently verified Meta thread; scheduled sync catches the rest.
      await Promise.allSettled([...senders].slice(0,12).map(sender=>syncInstagramInbox(Date.now()-24*60*60_000,sender)));
    });
    console.info('Instagram webhook: processed',{matched,stored});
    return new Response('OK');
  }catch{console.warn('Instagram webhook: persistence failed');return new Response('Temporary error',{status:503});}
}

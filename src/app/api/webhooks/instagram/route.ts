import { after } from 'next/server';
import { verifySignature, sendReply } from '@/lib/assistant/instagram';
import { serviceClient } from '@/lib/assistant/server';
import { getCatalog, matchApprovedFaq } from '@/lib/assistant/agent';
import { ruleReply } from '@/lib/assistant/rules';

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
    for(const entry of Array.isArray(payload.entry)?payload.entry:[]){
      if(String(entry.id)!==account) continue;
      matched++;
      for(const event of Array.isArray(entry.messaging)?entry.messaging:[]){
        if(!event.message?.mid || event.message.is_echo || String(event.recipient?.id)!==account || !event.sender?.id) continue;
        const timestamp=Number(event.timestamp);
        if(!Number.isFinite(timestamp)||timestamp<=0||timestamp>Date.now()+60000) continue;
        const body=typeof event.message.text==='string'?event.message.text.slice(0,2000):'[Media or unsupported message]';
        const {data,error}=await db.from('assistant_messages').upsert({external_id:String(event.message.mid),sender_id:String(event.sender.id),received_at:new Date(timestamp).toISOString(),body},{onConflict:'external_id',ignoreDuplicates:true}).select('id').maybeSingle();
        if(error) throw error;
        if(data)stored++;
        if(!data || typeof event.message.text!=='string') continue;
        // Default is off. Only narrow deterministic rules may send automatically.
        after(async()=>{
        const {data:settings}=await db.from('assistant_settings').select('auto_rules,auto_ai_faq,faq').eq('id',true).single();
        if(settings?.auto_rules||settings?.auto_ai_faq){
          try {
            const draft=ruleReply(body,await getCatalog(db),settings.faq || []);
            if(draft?.autoSafe && settings.auto_rules) await sendReply(data.id,draft.text);
            else if(!draft && settings.auto_ai_faq){const approved=await matchApprovedFaq(body,settings.faq||[]); if(approved?.autoSafe) await sendReply(data.id,approved.text);}
          }catch{/* message retained for admin review */}
        }
        });
      }
    }
    console.info('Instagram webhook: processed',{matched,stored});
    return new Response('OK');
  }catch{console.warn('Instagram webhook: persistence failed');return new Response('Temporary error',{status:503});}
}

import { z } from 'zod';
import { adminClient, instagramConfigured, serviceClient } from '@/lib/assistant/server';
import { draftReply } from '@/lib/assistant/agent';
import { sendReply, syncInstagramInbox, readInstagramReplyExamples } from '@/lib/assistant/instagram';
export const runtime='nodejs';
export const maxDuration=30;
const schema=z.discriminatedUnion('action',[
  z.object({action:z.literal('sync'),freshSince:z.number().int().nonnegative().optional()}),
  z.object({action:z.literal('examples')}),
  z.object({action:z.literal('handoff'),id:z.string().uuid(),review:z.boolean()}),
  z.object({action:z.literal('test'),message:z.string().trim().min(1).max(2000)}),
  z.object({action:z.literal('draft'),id:z.string().uuid()}),
  z.object({action:z.literal('send'),id:z.string().uuid(),text:z.string().trim().min(1).max(1500)}),
  z.object({action:z.literal('settings'),knowledge:z.string().max(4000),faq:z.array(z.object({question:z.string().trim().min(1).max(200),aliases:z.array(z.string().trim().min(1).max(200)).max(10),answer:z.string().trim().min(1).max(1000)})).max(30),auto_rules:z.boolean(),ai_enabled:z.boolean(),auto_ai_faq:z.boolean()}),
]);
export async function GET(){
  const db=await adminClient();if(!db)return Response.json({error:'Forbidden'},{status:403});
  const [messages,settings,usage]=await Promise.all([db.from('assistant_messages').select('*').order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(100),db.from('assistant_settings').select('*').eq('id',true).single(),db.from('assistant_usage').select('*').eq('month',new Date().toISOString().slice(0,7)+'-01').maybeSingle()]);
  if(messages.error||settings.error||usage.error)return Response.json({error:'Assistant database not available. Apply the migration first.'},{status:503});
  return Response.json({messages:messages.data,settings:settings.data,usage:usage.data,instagramConfigured:instagramConfigured(),aiConfigured:Boolean(process.env.OPENAI_API_KEY&&process.env.SUPABASE_SERVICE_ROLE_KEY)});
}
export async function POST(request:Request){
  const db=await adminClient();if(!db)return Response.json({error:'Forbidden'},{status:403});
  const origin=request.headers.get('origin');
  const allowedOrigins=[new URL(request.url).origin,'https://www.duthur.co','https://duthur.co'];
  if(!origin || !allowedOrigins.includes(origin))return Response.json({error:'Invalid origin'},{status:403});
  try{
    const parsed=schema.safeParse(await request.json());if(!parsed.success)return Response.json({error:'Invalid request'},{status:400});
    const data=parsed.data;
    if(data.action==='settings'){
      if((data.auto_rules||data.auto_ai_faq)&&!instagramConfigured())return Response.json({error:'Configure Instagram first'},{status:400});
      if((data.ai_enabled||data.auto_ai_faq)&&(!process.env.OPENAI_API_KEY||!process.env.SUPABASE_SERVICE_ROLE_KEY))return Response.json({error:'Configure AI credentials first'},{status:400});
      const {error}=await db.from('assistant_settings').update({knowledge:data.knowledge,faq:data.faq,auto_rules:data.auto_rules,ai_enabled:data.ai_enabled,auto_ai_faq:data.auto_ai_faq}).eq('id',true);
      if(error)throw Error('Settings could not be saved');return Response.json({ok:true});
    }
    if(data.action==='handoff'){
      const service=serviceClient();
      const {data:target,error}=await service.from('assistant_messages').select('sender_id').eq('id',data.id).maybeSingle();
      if(error||!target)return Response.json({error:'Conversation not found'},{status:404});
      const {data:latest}=await service.from('assistant_messages').select('id').eq('sender_id',target.sender_id).order('received_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle();
      if(latest?.id!==data.id)return Response.json({error:'New message arrived; refresh first'},{status:409});
      const {data:updated,error:saveError}=await service.from('assistant_messages').update({status:data.review?'review':'pending'}).eq('id',data.id).in('status',['pending','review']).select('id').maybeSingle();
      if(saveError||!updated)return Response.json({error:'Conversation already handled'},{status:409});
      return Response.json({ok:true});
    }
    if(data.action==='examples')return Response.json({examples:await readInstagramReplyExamples()});
    if(data.action==='sync')return Response.json(await syncInstagramInbox(data.freshSince));
    if(data.action==='test')return Response.json(await draftReply(db,data.message));
    if(data.action==='send'){await sendReply(data.id,data.text);return Response.json({ok:true});}
    const {data:message,error}=await db.from('assistant_messages').select('*').eq('id',data.id).single();
    if(error||!message)return Response.json({error:'Message not found'},{status:404});
    const {data:history}=await db.from('assistant_messages').select('body,reply').eq('sender_id',message.sender_id).lt('received_at',message.received_at).order('received_at',{ascending:false}).limit(4);
    return Response.json(await draftReply(db,message.body,(history||[]).reverse().flatMap(m=>[m.body,m.reply||''])));
  }catch(e){return Response.json({error:e instanceof Error?e.message:'Request failed'},{status:500});}
}

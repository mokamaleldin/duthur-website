import { timingSafeEqual } from 'node:crypto';
import { testAiConnection, answerConversation, getCatalog } from '@/lib/assistant/agent';
import { serviceClient } from '@/lib/assistant/server';
import { groupRuleReply, needsHuman, routineFallback } from '@/lib/assistant/rules';
import { syncInstagramInbox, chooseSalesReply, checkSalesGraph } from '@/lib/assistant/instagram';
import { planSalesTurn, parseReferral, referralProduct, salesFacts } from '@/lib/assistant/sales';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const preferredRegion = 'fra1';

export async function POST(request: Request) {
  const secret = process.env.INSTAGRAM_SYNC_SECRET;
  const actual = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from('Bearer ' + (secret || ''));
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ error: 'Invalid request' }, { status: 400 });
  try {
    if (body.checkAi === true) return Response.json({ ok: await testAiConnection() });
    // Authenticated synthetic regression test, no customer data and no Instagram send.
    if(body.checkConversation===true){
      const db=serviceClient();const catalog=await getCatalog(db);
      const {data:settings,error}=await db.from('assistant_settings').select('faq').eq('id',true).single();
      if(error||!settings)throw new Error('Assistant settings could not be loaded');
      const rule=groupRuleReply(['إسلام عليكم','ايه التشرتات اللي عندكم','و أسعارهما','و في توصيل لتركيا','إسطنبول'],catalog,settings.faq);
      const sizing=groupRuleReply(['طيب بالنسبة للمقاسات ايه المقاسات المتاحة و ازاي اعرف اذا المقاس دا مناسب معايا او لا ، و التوصيل متاح فين'],catalog,settings.faq);
      const diagnostic:{output?:string;reason?:string}={};
      const ai=await answerConversation(db,'لو بحب التيشيرتات اللي فيها فكرة وعايز اعرف الفرق بين التصميمات، ترشحولي ايه؟ واغسلها ازاي؟',catalog,settings.faq,[],diagnostic);
      return Response.json({ok:!!rule&&!!ai&&!!sizing,rule:rule?.text||null,sizing:sizing?.text||null,ai:ai?.text||null,diagnostic});
    }
    if(body.checkBroad===true){
      const db=serviceClient();const catalog=await getCatalog(db);
      const {data:settings,error}=await db.from('assistant_settings').select('faq').eq('id',true).single();
      if(error||!settings)throw new Error('Assistant settings could not be loaded');
      const questions=['هل عندكم استبدال؟ وازاي الدفع؟','طيب بالنسبة للمقاسات ايه المتاح وازاي اعرف مقاسي والتوصيل فين؟','شفت اعلان معاكم، هل اقدر اطلب اونلاين؟','حابب اعمل تعاون معاكم في اعلان'];
      const answers=await Promise.all(questions.map(async q=>{
        const answer=groupRuleReply([q],catalog,settings.faq)||await answerConversation(db,q,catalog,settings.faq,['كنت بسأل عن التيشيرتات المتاحة']);
        return {q,human:needsHuman(q),source:answer?.source||'fallback',handoff:answer?.handoff||needsHuman(q),text:answer?.text||routineFallback(q,catalog,settings.faq).text};
      }));
      return Response.json({ok:answers.every((a,i)=>a.handoff===(i===3)&&a.source!=='fallback'),answers});
    }
    if(body.checkFitAndValue===true){
      const db=serviceClient(),catalog=await getCatalog(db);
      const {data:settings,error}=await db.from('assistant_settings').select('faq,auto_rules,auto_ai_faq').eq('id',true).single();
      if(error||!settings)throw new Error('Assistant settings could not be loaded');
      const product=catalog.find(p=>p.slug.includes('bila-aqarib'))?.slug||null;
      const scar=catalog.flatMap(p=>p.product_variants.filter(v=>v.active&&Number(v.stock_quantity)>0&&Number(v.stock_quantity)<=5).map(v=>({product:p,variant:v}))).find(x=>Object.values(x.variant.option_values).some(v=>/^(S|M|L|XL|XXL)$/i.test(v)));
      const selected=scar?Object.values(scar.variant.option_values).find(v=>/^(S|M|L|XL|XXL)$/i.test(v)):null;
      const cases=[{name:'price objection',bodies:['طب ليه أسعاركوا غالية كده؟'],context:[],ad:product},{name:'remove front logo',bodies:['ممكن أشيل اللوجو اللي قدام؟'],context:[],ad:product},{name:'unsafe fit',bodies:['طولي 190 سم وزني 110 كيلو، ينفع XL؟'],context:[],ad:product},{name:'borderline fit',bodies:['طولي 182 سم وزني 100 كيلو، اي مقاس؟'],context:[],ad:product},{name:'sold-out XL',bodies:['مقاس XL في بلا عقارب موجود؟'],context:[],ad:product},...(scar&&selected?[{name:'verified low stock',bodies:['لسه بفكر ومش متأكد اطلب ولا لأ'],context:['Customer: '+scar.product.title_ar+' مقاس '+selected],ad:scar.product.slug}]:[])];
      const batch=body.batch===1?1:0;
      const results=await Promise.all(cases.slice(batch*3,batch*3+3).map(async t=>{const answer=await chooseSalesReply(db,t.bodies,catalog,settings,t.context,t.ad,false);return {name:t.name,source:answer?.source||null,text:answer?.text||null,handoff:answer?.handoff||false,facts:salesFacts(t.bodies.join(' '),t.context,catalog,t.ad)};}));
      return Response.json({ok:results.every(t=>t.text&&!t.handoff),results});
    }
    if(body.checkSalesGraph===true)return Response.json(await checkSalesGraph());
    // Synthetic only: deliberately never call sendReply, sync, or insert customer records here.
    if(body.checkSales===true){
      const db=serviceClient(),catalog=await getCatalog(db);
      const {data:settings,error}=await db.from('assistant_settings').select('faq,auto_rules,auto_ai_faq').eq('id',true).single();
      if(error||!settings)throw new Error('Assistant settings could not be loaded');
      const product=catalog.find(p=>p.slug.includes('bila-aqarib'))?.slug||null;
      const cases=[
        {name:'price from ad',bodies:['بكام؟'],context:[],ad:product},
        {name:'price objection',bodies:['السعر غالي شوية، ليه كده؟'],context:['Customer: بلا عقارب بكام؟','Brand: السعر الحالي موجود على الموقع.'],ad:product},
        {name:'split measurements',bodies:['وزني 90 كيلو'],context:['Customer: عايز أعرف مقاسي','Brand: ابعت طولك ووزنك','Customer: طولي 190 سم'],ad:product},
        {name:'previous Meta reply',bodies:['طيب ازاي اطلب؟'],context:['Customer: في شحن لتركيا؟','Brand: الشحن متاح لكل تركيا، الدفع مسبق.'],ad:product},
        {name:'policies',bodies:['في محل او استلام من مكان؟ و الدفع عند الباب؟'],context:[],ad:null},
        {name:'close without pressure',bodies:['تمام شكرا مش هشتري حاليا'],context:['Brand: تقدر تطلب من الموقع.'],ad:null},
        {name:'collaboration',bodies:['عايز اعمل تعاون معاكم'],context:[],ad:null},
        {name:'unknown ad',bodies:['بكام اللي في الإعلان؟'],context:[],ad:'__unknown_ad__'},
        {name:'stock alternative',bodies:['لو المقاس XL مش موجود في التصميم ده، فيه بديل؟'],context:['Customer: عايز بلا عقارب','Brand: عندنا أكتر من تصميم.'],ad:product},
      ];
      const batch=typeof body.batch==='number'?Math.max(0,Math.min(2,Math.floor(body.batch))):0;
      const results=await Promise.all(cases.slice(batch*3,batch*3+3).map(async test=>{
        const answer=await chooseSalesReply(db,test.bodies,catalog,settings,test.context,test.ad,false);
        return {name:test.name,source:answer?.source||null,handoff:answer?.handoff||false,text:answer?.text||null,facts:salesFacts(test.bodies.join(' '),test.context,catalog,test.ad)};
      }));
      const time=new Date().toISOString(),previous=new Date(Date.now()-1000).toISOString();
      const account='100',sender='200',other='300';
      const msg=(id:string,from:string,to:string,text:string,created_time:string)=>({id,from:{id:from},to:{data:[{id:to}]},message:text,created_time});
      const previousMeta=[msg('out',account,sender,'السعر 899₺',time),msg('in',sender,account,'بكام؟',previous)];
      const continued=[msg('new',sender,account,'طيب المقاسات؟',time),msg('out',account,sender,'السعر 899₺',previous)];
      const independent=[msg('other',other,account,'السعر؟',time)];
      const referral=parseReferral({message:{referral:{source:'ADS',ad_id:'123456',ref:'بلا عقارب'}}});
      const checks={skipAnswered:planSalesTurn(previousMeta,account)===null,continueAfterMeta:planSalesTurn(continued,account)?.context[0]==='Brand: السعر 899₺',isolateSenders:planSalesTurn(independent,account,sender)===null,adMapping:!!referral&&referralProduct(referral.hint,catalog)===product};
      return Response.json({ok:results.every(r=>r.text&&r.handoff===(r.name==='collaboration'))&&Object.values(checks).every(Boolean),checks,results});
    }
    const result = await syncInstagramInbox(body.checkOnly === true ? undefined : Date.now() - 24*60*60_000);
    console.info('Instagram scheduled sync completed', result);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const reason = error instanceof Error && /^(Instagram credentials not configured|Assistant settings could not be loaded|Instagram could not return conversations. Check permissions and token.|Unexpected response from Instagram|Catalog unavailable|Could not save messages to the inbox.|The operation was aborted due to timeout)$/.test(error.message) ? error.message : 'Unexpected upstream error';
    console.error('Instagram scheduled sync failed', { reason });
    return Response.json({ ok: false, error: 'Instagram sync failed' }, { status: 502 });
  }
}

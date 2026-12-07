import { mentionedProducts, normalize, measurements, estimateSize, safeModelText, ruleReply, groupRuleReply, needsHuman, routineFallback, formatCustomerReply, type CatalogProduct, type Faq, type Draft } from './rules';

export type GraphMessage={id?:string;created_time?:string;from?:{id?:string};to?:{data?:{id?:string}[]};message?:string};
export type SalesTurn={sender:string;latestId:string;latestTime:number;bodies:string[];context:string[]};
const body=(m:GraphMessage)=>typeof m.message==='string'&&m.message.trim()?m.message.slice(0,2000):'[Media or unsupported message]';

// Graph is authoritative: only the newest unanswered customer group is actionable.
// Do not mistake messages sent by Meta, a staff member, or this bot for new inquiries.
export function planSalesTurn(messages:GraphMessage[],account:string,expectedSender?:string):SalesTurn|null{
  const sorted=messages.map((m,index)=>({m,index})).filter(x=>x.m.id&&Number.isFinite(Date.parse(x.m.created_time||''))).sort((a,b)=>Date.parse(b.m.created_time!)-Date.parse(a.m.created_time!)||a.index-b.index).map(x=>x.m);
  const latest=sorted[0];
  if(!latest||latest.from?.id===account||!latest.from?.id||!/^\d+$/.test(latest.from.id)||!latest.to?.data?.some(r=>r.id===account))return null;
  const sender=latest.from.id;
  if(expectedSender&&expectedSender!==sender)return null;
  const valid=(m:GraphMessage)=>m.from?.id===account?m.to?.data?.some(r=>r.id===sender):m.from?.id===sender&&m.to?.data?.some(r=>r.id===account);
  const open:GraphMessage[]=[];
  for(const m of sorted){if(m.from?.id===account||!valid(m))break;open.push(m);}
  const context=sorted.slice(open.length,open.length+16).filter(valid).reverse().map(m=>(m.from?.id===account?'Brand: ':'Customer: ')+safeModelText(body(m)));
  return {sender,latestId:latest.id!,latestTime:Date.parse(latest.created_time!),bodies:open.reverse().map(body),context};
}
export function referralProduct(hint:string,products:CatalogProduct[]):string|null{
  const found=mentionedProducts(hint,products);
  return found.length===1?found[0].slug:null;
}
export function parseReferral(event:unknown):{adId:string|null;hint:string}|null{
  if(!event||typeof event!=='object')return null;
  const e=event as Record<string,any>;
  const r=e.referral||e.message?.referral||e.postback?.referral;
  if(!r||typeof r!=='object'||(!r.ad_id&&String(r.source||'').toUpperCase()!=='ADS'))return null;
  const id=String(r.ad_id||'');
  const hint=[r.ref,r.ad_title,r.ads_context_data?.ad_title,r.ad_context_data?.ad_title,r.ads_context_data?.title,r.ad_context_data?.title].filter(x=>typeof x==='string').map(x=>safeModelText(x)).join(' ').slice(0,600);
  return {adId:/^\d{5,30}$/.test(id)?id:null,hint};
}
export function salesFacts(message:string,context:string[],catalog:CatalogProduct[],adProduct:string|null){
  // Prefer latest explicit names over an older ad or product discussion.
  const explicit=mentionedProducts(message,catalog);
  const recent=[...context].reverse().filter(x=>x.startsWith('Customer: ')).map(x=>mentionedProducts(x,catalog)).find(x=>x.length);
  const brand=[...context].reverse().filter(x=>x.startsWith('Brand: ')).map(x=>mentionedProducts(x,catalog)).find(x=>x.length===1);
  const focused=explicit.length===1?explicit[0].slug:explicit.length>1?null:recent?.length===1?recent[0].slug:(adProduct==='__unknown_ad__'?null:adProduct)||brand?.[0]?.slug||null;
  const customer=[...context.filter(x=>x.startsWith('Customer: ')).map(x=>x.slice(10)),message].slice(-8);
  const measurement=measurements(normalize([...customer].reverse().join(' ')));
  // Only pass a recommendation when both measurements were supplied; never infer measurements.
  const size=measurement?estimateSize(measurement.height,measurement.weight):null;
  const matching=size?catalog.filter(p=>p.product_variants.some(v=>v.active&&v.stock_quantity>0&&Object.values(v.option_values).some(x=>x.toUpperCase()===size))).map(p=>p.slug):[];
  return {focusedProduct:focused,adProduct:adProduct==='__unknown_ad__'?null:adProduct,fromAd:!!adProduct,measurements:measurement,sizeEstimate:size,availableIn:matching};
}
export function salesRule(bodies:string[],catalog:CatalogProduct[],faq:Faq[],context:string[],adProduct:string|null):Draft|null{
  // The model must handle contextual questions, objections, ad enquiries, and buying signals.
  // Saved answers are only for standalone, unambiguous, low-cost cases.
  if(context.length||adProduct||bodies.some(needsHuman))return null;
  const q=normalize(bodies.join(' '));
  if(/اعلان|مناسب|انسب|اختار|تنصح|غالي|ارخص|خصم|اطلب|اشتري|حجز|فرق|ترشح|مقاس|size|fit|recommend|expensive|buy|order|beden|siparis|pahali/i.test(q))return null;
  return groupRuleReply(bodies,catalog,faq);
}
export function salesFallback(message:string,catalog:CatalogProduct[],faq:Faq[],context:string[],adProduct:string|null):Draft {
  const facts=salesFacts(message,context,catalog,adProduct);
  const q=normalize(message);
  const p=catalog.find(p=>p.slug===facts.focusedProduct);
  if(p&&/^(?:و\s*)?(?:السعر|سعره|بكام|بكم|قديش|كم سعره|how much|price|fiyat|ne kadar)$/.test(q)){
    const result=ruleReply('سعر '+p.title_ar.split('—')[0].trim(),catalog,faq);
    if(result)return result;
  }
  // No blind generic quote when the customer refers to an unknown ad product.
  if(!p&&/^(?:و\s*)?(?:السعر|سعره|بكام|بكم|قديش|كم سعره)$/.test(q)&&(context.length||adProduct)){
    return {text:'تقصد أي تصميم تحديدًا؟ عشان أقول لك سعره والمقاسات المتوفرة حاليًا.',source:'rule',autoSafe:true};
  }
  const fallback=routineFallback(message,catalog,faq,context);
  return {...fallback,text:formatCustomerReply(fallback.text)};
}

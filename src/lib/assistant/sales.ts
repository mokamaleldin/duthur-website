import { mentionedProducts, normalize, measurements, estimateSize, safeModelText, ruleReply, groupRuleReply, needsHuman, routineFallback, formatCustomerReply, localeFor, privateOrUnsupported, type CatalogProduct, type Faq, type Draft } from './rules';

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
  const selectedSize=[message,...customer.slice(0,-1).reverse()].map(x=>normalize(x).match(/\b(xxxl|xxl|xl|xs|s|m|l)\b/i)?.[1]?.toUpperCase()).find(Boolean)||null;
  const fitRisk=measurement?(!size?'outside_estimate':!matching.length?'unavailable':size==='XL'&&(measurement.weight>=95||measurement.height>=185)?'borderline':'estimated'):null;
  const variants=focused&&selectedSize?catalog.find(p=>p.slug===focused)?.product_variants.filter(v=>v.active&&Object.values(v.option_values).some(x=>x.toUpperCase()===selectedSize)):undefined;
  const selectedStock=variants?.length===1?Number(variants[0].stock_quantity):null;
  return {selectedSize,selectedStock,fitRisk,focusedProduct:focused,adProduct:adProduct==='__unknown_ad__'?null:adProduct,fromAd:!!adProduct,measurements:measurement,sizeEstimate:size,availableIn:matching};
}

export function fittingSafety(message:string,context:string[],catalog:CatalogProduct[],adProduct:string|null):{text:string;standalone:boolean}|null{
  const facts=salesFacts(message,context,catalog,adProduct),q=normalize(message);
  if(privateOrUnsupported(message)||!facts.measurements||!facts.fitRisk||facts.fitRisk==='estimated')return null;
  const latestMeasurements=measurements(q)||/(?:الطول|طول|طولي|طوال|height|boy|الوزن|وزن|وزني|وازن|weight|kilo)\s*\d|\b\d{2,3}\s*(?:kg|cm|كيلو|كغ|سم)(?:\s|$)/i.test(q);
  if(!latestMeasurements&&!/مقاس|يناسب|يلبس|واسع|ضيق|size|fit|beden|uygun/i.test(q))return null;
  // Do not infer a fit from measurements when the buyer merely asks stock for an explicit size.
  if(!latestMeasurements&&facts.selectedSize&&/متوفر|موجود|available|stock|stok/i.test(q)&&!/يناسب|يلبس|fit|uygun/i.test(q))return null;
  const locale=localeFor(message),size=facts.sizeEstimate;
  const soldOut=!!size&&catalog.some(p=>p.product_variants.some(v=>v.active&&Number(v.stock_quantity)===0&&Object.values(v.option_values).some(x=>x.toUpperCase()===size)));
  let text:string;
  if(locale==='ar'){
    text=facts.fitRisk==='borderline'?'مقاس XL هو الأقرب في التقدير، لكن مش عايزين نرشح لك مقاس يطلع ضيق.\n\nممكن تقيس عرض تيشيرت مريح عندك من تحت الإبط للإبط بالسنتيمتر ونقارنه بجدول المقاسات؟':facts.fitRisk==='outside_estimate'?'للأسف ما نقدرش نرشح لك مقاس مناسب بثقة بالقياسات دي حاليًا، ومش عايزين تطلب تيشيرت يطلع مش مناسب لك.':('للأسف المقاس الأقرب لك حسب القياسات هو '+size+'، و'+(soldOut?'المقاس ده خلص':'هو مش متاح')+' حاليًا.\n\nما نحبش نرشح لك مقاس أصغر ويطلع مش مناسب. إن شاء الله نحاول نوفره تاني.');
  }else if(locale==='tr'){
    text=facts.fitRisk==='borderline'?'XL tahmini olarak en yakın beden, ancak dar gelmesini istemeyiz. Rahat bir tişörtünüzün koltuk altından koltuk altına genişliğini santimetre olarak ölçebilir misiniz?':facts.fitRisk==='outside_estimate'?'Maalesef bu ölçülerle uygun bir beden öneremiyoruz. Size uygun olmayan bir tişört sipariş etmenizi istemeyiz.':('Tahmini bedeniniz '+size+' ancak şu anda mevcut değil. Sırf stokta olduğu için daha küçük beden önermiyoruz.');
  }else{
    text=facts.fitRisk==='borderline'?'XL is the closest estimate, but we do not want you to order a shirt that may be too tight. Could you measure the width of a comfortable T-shirt from armpit to armpit?':facts.fitRisk==='outside_estimate'?'Unfortunately we cannot confidently recommend a size for these measurements right now. We do not want you to order something that will not fit.':('Your estimated size is '+size+', but it is currently unavailable. We would not recommend a smaller size just because it is in stock.');
  }
  const other=/سعر|بكام|بكم|شحن|توصيل|دفع|تطريز|خامة|لون|استبدال|استرجاع|لوجو|price|shipping|payment|material|embroidery|logo|fiyat|kargo|odeme|nakis/i.test(q);
  return {text,standalone:!other&&!needsHuman(message)};
}
// Only use real, positive stock for the exact design and selected size. No invented urgency.
export function limitedStockNote(message:string,context:string[],catalog:CatalogProduct[],adProduct:string|null):string|null{
  const q=normalize(message);
  if(!/متردد|محتار|لسه بفكر|بفكر|افكر|مش متاكد|مو متاكد|هل اقرر|not sure|thinking|hesitat|kararsız|kararsiz/i.test(q))return null;
  if(/مش هشتري|مش عايز|مش حابب|مش مهتم|لا شكرا|not interested|not buying|istemiyorum|مقاس|ضيق|واسع|يناسب|fit|beden/i.test(q))return null;
  if(needsHuman(message)||privateOrUnsupported(message))return null;
  const facts=salesFacts(message,context,catalog,adProduct);
  if(!facts.focusedProduct||!facts.selectedSize||!facts.selectedStock||facts.selectedStock>5||!Number.isInteger(facts.selectedStock)||facts.fitRisk&&facts.fitRisk!=='estimated')return null;
  const product=catalog.find(p=>p.slug===facts.focusedProduct);
  if(!product)return null;
  const locale=localeFor(message),count=facts.selectedStock,size=facts.selectedSize;
  const name=product['title_'+locale as 'title_ar'|'title_tr'|'title_en'].split('—')[0].trim();
  if((context.filter(x=>x.startsWith('Brand: ')).join(' ').includes('متبقي حاليًا')||context.filter(x=>x.startsWith('Brand: ')).join(' ').includes('currently left')))return null;
  return locale==='ar'?'للتوضيح، متبقي حاليًا '+(count===1?'تيشيرت واحد':count===2?'تيشيرتين':count+' تيشيرتات')+' من مقاس '+size+' في تصميم «'+name+'».':locale==='tr'?name+' tasarımında '+size+' bedenden şu anda '+count+' adet kaldı.':count+' currently left in size '+size+' of '+name+'.';
}


export function soldOutReply(message:string,context:string[],catalog:CatalogProduct[],adProduct:string|null):Draft|null{
  const q=normalize(message);
  if(localeFor(message)!=='ar'||needsHuman(message)||privateOrUnsupported(message)||!/متوفر|موجود|عندكم|متاح|خلص|نفد/.test(q)||/يناسب|يلبس|طولي|وزني|طول|وزن|شحن|توصيل|سعر|بكام|دفع|خامة|استبدال|لوجو|لون/.test(q))return null;
  const facts=salesFacts(message,context,catalog,adProduct);
  if(!facts.focusedProduct||!facts.selectedSize||facts.selectedStock!==0)return null;
  const p=catalog.find(p=>p.slug===facts.focusedProduct);
  if(!p)return null;
  const size=facts.selectedSize;
  const alternatives=catalog.filter(x=>x.slug!==p.slug&&x.product_variants.some(v=>v.active&&v.stock_quantity>0&&Object.values(v.option_values).some(n=>n.toUpperCase()===size)));
  const title=(x:CatalogProduct)=>x.title_ar.split('—')[0].trim();
  const text='للأسف مقاس '+size+' في تصميم «'+title(p)+'» خلص حاليًا. إن شاء الله نحاول نوفره تاني.'+(alternatives.length?'\n\nالمقاس نفسه متوفر في '+alternatives.map(title).join(' و')+'، لو حابب تشوف التصميمات التانية.':'');
  return {text:formatCustomerReply(text),source:'rule',autoSafe:true};
}

export function salesRule(bodies:string[],catalog:CatalogProduct[],faq:Faq[],context:string[],adProduct:string|null):Draft|null{
  // The model must handle contextual questions, objections, ad enquiries, and buying signals.
  // Saved answers are only for standalone, unambiguous, low-cost cases.
  const safety=fittingSafety(bodies.join('\n'),context,catalog,adProduct);
  if(safety?.standalone)return {text:formatCustomerReply(safety.text),source:'rule',autoSafe:true};
  const sold=soldOutReply(bodies.join('\n'),context,catalog,adProduct);if(sold)return sold;
  if(context.length||adProduct||bodies.some(needsHuman))return null;
  const q=normalize(bodies.join(' '));
  if(/اعلان|مناسب|انسب|اختار|تنصح|غالي|ارخص|خصم|اطلب|اشتري|حجز|فرق|ترشح|مقاس|size|fit|recommend|expensive|buy|order|beden|siparis|pahali/i.test(q))return null;
  return groupRuleReply(bodies,catalog,faq);
}
export function salesFallback(message:string,catalog:CatalogProduct[],faq:Faq[],context:string[],adProduct:string|null):Draft {
  const facts=salesFacts(message,context,catalog,adProduct);
  const safety=fittingSafety(message,context,catalog,adProduct);
  if(safety?.standalone)return {text:formatCustomerReply(safety.text),source:'rule',autoSafe:true};
  const sold=soldOutReply(message,context,catalog,adProduct);if(sold)return sold;
  const q=normalize(message);
  const stock=limitedStockNote(message,context,catalog,adProduct);
  if(stock&&localeFor(message)==='ar')return {text:formatCustomerReply('خد وقتك طبعًا.\n\n'+stock),source:'rule',autoSafe:true};
  if(/(?:اشيل|تشيل|شيل|ازيل|ازالة|بدون|من غير|مش عايز)\s+(?:ال)?(?:لوجو|لوغو|شعار)|(?:لوجو|لوغو|شعار).*(?:اشيل|تشيل|بدون|ازالة)/.test(q)&&! /شحن|توصيل|دفع|مقاس|سعر/.test(q))return {text:formatCustomerReply('للأسف مش متاح تعديل اللوجو أو إزالة التطريز حسب الطلب. إحنا براند بنقدم تصاميمنا الخاصة جاهزة، واللوجو جزء من التصميم.'),source:'rule',autoSafe:true};
  if(/غالي|غالية|غاليه|ارتفاع السعر|expensive|pahali/i.test(q)&&localeFor(message)==='ar'&&!/شحن|توصيل|دفع|مقاس|خصم|طلب/.test(q))return {text:formatCustomerReply('التصميم بالكامل تطريز مش طباعة، من التصميم الموجود على الظهر للوجو دُثُر على الصدر.\n\nوالتطريز نفسه تكلفته عالية، فاخترنا خامة قطن تقيلة وجودتها عالية عشان تستحمل التطريز وتحافظ على شكل التيشيرت.\n\nوده من أهم أسباب السعر؛ بنهتم إنك تلبس حاجة مميزة فعلًا، مش مجرد تيشيرت عادي.'),source:'rule',autoSafe:true};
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
  return {...fallback,text:formatCustomerReply(safety?safety.text+'\n\n'+fallback.text:fallback.text)};
}

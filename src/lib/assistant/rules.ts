export type CatalogProduct = {
  slug:string; title_ar:string; title_en:string; title_tr:string; base_price:number; compare_at_price?:number|null;
  description_ar?:string; description_en?:string; description_tr?:string;
  material_fit_ar?:string; material_fit_en?:string; material_fit_tr?:string; size_chart?:unknown;
  product_variants:{option_values:Record<string,string>;price:number;compare_at_price?:number|null;stock_quantity:number;active:boolean}[];
};
export type Faq={question:string;aliases:string[];answer:string};
export type Draft={text:string;source:'rule'|'ai'|'review';autoSafe:boolean;handoff?:boolean};
const site='https://www.duthur.co';
export const normalize=(s:string)=>s.toLowerCase().normalize('NFKC').replace(/[٠-٩۰-۹]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.includes(c)?'٠١٢٣٤٥٦٧٨٩'.indexOf(c):'۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[\u064b-\u065f\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
export function needsHuman(message:string){
  const q=normalize(message);
  // Only actual individual decisions, not questions about ordinary policies.
  return /(?:^|\s)(?:تعاون|شراك[ةه]|partnership|collab(?:oration)?|iş birliği|işbirliği)(?:\s|$)|(?:ممكن|حابب|حاب|بدي|عايز|اريد|نريد|عرض|اقتراح)\s+(?:نعمل |نعقد |نتفق على )?(?:تعاون|شراك[ةه]|اعلان معكم|اعمل اعلان)|(?:سعر الجمل[ةه]|بالجمل[ةه]|طلب جمل[ةه]|wholesale|toptan)|(?:دفعت|حولت|ارسلت الحواله|تم الدفع|تم التحويل|i (?:have )?paid|payment sent|odeme yaptim)|(?:وين طلبي|فين طلبي|تتبع طلبي|طلبي لم يصل|طلبي ما وصل|وصلني غلط|وصلني تالف|وصلني مقاس غلط|رقم طلبي|my order (?:has not|is late|did not|never arrived)|where is my order|siparisim nerede)|(?:اريد|عايز|عاوز|بدي|حابب|ارغب)\s+(?:استرجاع|استرداد|استبدال|ارجاع|تبديل)(?:\s|$)|(?:اعملولي|تعملولي|ادوني|ممكن تعطوني)\s+(?:خصم خاص|سعر خاص)|(?:i want (?:a refund|to return|to exchange)|refund my order|iade etmek istiyorum)/i.test(q);
}
export function privateOrUnsupported(message:string){
  return /\[Media or unsupported message\]|(?:\+?\d[\s().-]*){9,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:iban|password|mahallesi|sokak|daire|adresim)\b|عنواني|رقم هاتفي|رقمي|كلمة مرور|رمز التحقق/i.test(message.replace(/[٠-٩۰-۹]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.includes(c)?'٠١٢٣٤٥٦٧٨٩'.indexOf(c):'۰۱۲۳۴۵۶۷۸۹'.indexOf(c))));
}
export function safeModelText(message:string):string {
  return message.split('\n').map(line=>privateOrUnsupported(line)
    ? (line==='[Media or unsupported message]'?'[Customer sent an attachment; contents unavailable]':'[Private details omitted; direct customer to secure checkout if needed]')
    : line).join('\n').slice(0,6000);
}
export function handoffReply(message:string):string {
  const q=normalize(message),l=localeFor(message);
  const partnership=/تعاون|شراك[ةه]|تسويق|اعلان|مؤثر|بالجمل[ةه]|بيع جمل[ةه]|سعر الجمل[ةه]|partnership|collab|wholesale|iş birliği|işbirliği|toptan/.test(q);
  if(l==='tr')return partnership?'Merhaba, ilginiz için teşekkür ederiz. İş birliği detaylarını buradan paylaşabilirsiniz; ekibimiz inceleyip size dönüş yapacak.':'Mesajınızı aldık. Ekibimiz konuyu inceleyip size buradan dönüş yapacak.';
  if(l==='en')return partnership?'Thanks for reaching out! Feel free to share the collaboration details here. Our team will review them and get back to you.':'Thanks for your message. Our team will review the details and get back to you here.';
  if(/عايز اطلب|بدي اطلب|اريد اطلب|حجز|احجز|تاكيد طلب/.test(q))return 'ابعتلنا التصميم والمقاس والمدينة، وهنأكد لك التوفر وتفاصيل الطلب قبل الدفع.';
  return partnership?'شكرًا لاهتمامك بدُثُر. ممكن تبعتلنا تفاصيل التعاون؟ الإدارة هتراجعها وتتواصل معك.':'هنراجع طلبك ونتواصل معك في أقرب وقت ممكن.';
}
export function manualOnlyFaq(f:Faq){return /يدوي فقط|تعاون|collaboration|partnership/i.test(f.question);}
const names:Record<string,string[]>={
  'duthur-bila-aqarib-oversize-tshirt':['بلا عقارب','بلاعقارب','bila aqarib'],
  'duthur-min-huna-alasl-oversize-tshirt':['من هنا الاصل','من هنا اصل','min huna al asl','min huna alasl'],
  'duthur-walilhurriya-alhamra-bab-oversize-tshirt':['وللحرية الحمراء باب','للحرية الحمراء باب','على الحرية الحمراء باب','الحرية الحمراء','walilhurriya alhamra bab'],
};
export function mentionedProducts(message:string,products:CatalogProduct[]):CatalogProduct[]{
  const q=normalize(message);
  return products.filter(p=>[...(names[p.slug]||[]),p.title_ar,p.title_en,p.title_tr,p.slug].filter(Boolean).some(n=>q.includes(normalize(n))));
}
const shortTitle=(p:CatalogProduct,locale:'ar'|'en'|'tr')=>locale==='ar'?p.title_ar.split('—')[0].trim():p[('title_'+locale) as 'title_ar'|'title_en'|'title_tr'];
function priceLabel(p:CatalogProduct,locale:'ar'|'en'|'tr'){
  const v=p.product_variants.filter(v=>v.active&&v.stock_quantity>0);
  if(!v.length)return null;
  const prices=[...new Set(v.map(x=>Number(x.price)))];
  if(prices.some(x=>!Number.isFinite(x)||x<0))return null;
  if(prices.length!==1)return locale==='ar'?`${Math.min(...prices)}–${Math.max(...prices)}₺`:`${Math.min(...prices)}–${Math.max(...prices)} TL`;
  const price=prices[0],old=[...new Set(v.map(x=>Number(x.compare_at_price??p.compare_at_price??0)))];
  if(old.length===1&&Number.isFinite(old[0])&&old[0]>price){
    const discount=Math.round((old[0]-price)/old[0]*100);
    return locale==='ar'?`${price}₺ بدل ${old[0]}₺ (خصم ${discount}%)`:`${price} TL / ${old[0]} TL (-${discount}%)`;
  }
  return `${price}₺`;
}
// Same height/weight range and nearest-midpoint model as the storefront SizeFinder.
export function estimateSize(height:number,weight:number){
  if(height<158||height>198||weight<48||weight>120)return null;
  const sizes=['S','M','L','XL','XXL'];
  const nearest=(v:number,centers:number[])=>centers.reduce((best,x,i)=>Math.abs(v-x)<Math.abs(v-centers[best])?i:best,0);
  return sizes[Math.max(nearest(height,[165,173,180,185,190]),nearest(weight,[56.5,67.5,80,93.5,109]))];
}
export function measurements(q:string){
  const h=q.match(/(?:الطول|طول|طولي|طوال|height|boy)\s*(\d{3})\b/)||q.match(/\b(\d{3})\s*(?:cm|سم|سنتيمتر)\b/);
  const w=q.match(/(?:الوزن|وزن|وزني|وازن|weight|kilo)\s*(\d{2,3})\b/)||q.match(/\b(\d{2,3})\s*(?:kg|كغ|كجم|كيلو|ك)\b/);
  if(h&&w)return {height:Number(h[1]),weight:Number(w[1])};
  return null;
}
export function localeFor(message:string):'ar'|'en'|'tr'{
  return /[\u0600-\u06ff]/.test(message)?'ar':/\b(merhaba|selam|site|fiyat|ne kadar|web sitesi|kargo|beden|boy|kilo|ödeme|nerede|neredesiniz|mağaza|nakış|baskı|marka|iade|teslimat|yıkama|teşekkür)\b/i.test(message)?'tr':'en';
}
export function ruleReply(message:string,products:CatalogProduct[],faq:Faq[]=[]):Draft|null{
  if(needsHuman(message)||privateOrUnsupported(message))return null;
  const raw=normalize(message),locale=localeFor(message),ar=locale==='ar',tr=locale==='tr';
  const rule=(text:string):Draft=>({text:formatCustomerReply(text),source:'rule',autoSafe:true});
  const q=raw.replace(/^(السلام عليكم ورحمة الله وبركاته|السلام عليكم|اسلام عليكم|سلام عليكم|مرحبا|اهلا|هلا|merhaba|selam|hello|hi)\s+/,'');
  if(isGreeting(raw))return rule(ar?(/سلام عليكم/.test(raw)?'وعليكم السلام ورحمة الله وبركاته، أهلًا بك.':'أهلًا بك، كيف نقدر نساعدك؟'):tr?'Merhaba! Nasıl yardımcı olabiliriz?':'Hi! How can we help?');
  if(/^(هل انت روبوت|هل انت بوت|انت بوت|انت روبوت|هل هذا رد الي|هل انت ذكاء اصطناعي|are you a bot|are you ai|are you human|bot musun)$/.test(q))return rule(ar?'ده نظام الردود الخاص بدُثُر، وفريقنا بيتابع معك لو احتجت مساعدة إضافية.':tr?'DUTHUR’un otomatik yanıt sistemiyim. Gerektiğinde ekibimiz yardımcı olur.':'This is DUTHUR’s automated reply system. Our team can help when needed.');
  if(/^(لينك|لينك الموقع|رابط الموقع|الموقع|website|website link|site|web sitesi)$/.test(q))return rule(ar?'تقدر تشوف كل التصميمات على موقعنا: '+site+'/ar/products':tr?'Tüm tasarımlar: '+site+'/tr/products':'Explore our designs: '+site+'/en/products');
  const matched=faq.filter(f=>!manualOnlyFaq(f)&&[f.question,...f.aliases].some(v=>normalize(v)===q));
  if(matched.length===1&&matched[0].answer.trim())return rule(cleanReply(matched[0].answer));
  if(matched.length>1)return null;
  const m=measurements(q);
  // Measurements are only auto-answered for a standalone size inquiry, not arbitrary order text.
  if(m&&/^(?:(?:الطول|طول|طولي|طوال|height|boy|الوزن|وزن|وزني|وازن|weight|kilo|cm|kg|سم|سنتيمتر|كغ|كجم|كيلو|ك)\s*|\d+\s*|و\s*)+$/.test(q)){
    const size=estimateSize(m.height,m.weight);
    if(!ar)return null;
    if(!size)return rule('للأسف ما نقدرش نرشح لك مقاس مناسب بثقة بالقياسات دي حاليًا. ما نحبش تطلب تيشيرت ويطلع مش مناسب لك.');
    const available=products.filter(p=>p.product_variants.some(v=>v.active&&v.stock_quantity>0&&Object.values(v.option_values).some(x=>x.toUpperCase()===size)));
    if(!available.length)return rule(`للأسف المقاس الأقرب لك حسب القياسات هو ${size}، وهو غير متاح حاليًا. ما نحبش نرشح لك مقاس أصغر ويطلع مش مناسب. إن شاء الله نحاول نوفره تاني.`);
    if(size==='XL'&&(m.weight>=95||m.height>=185))return rule('مقاس XL هو الأقرب في التقدير، لكن عشان ما نرشحش لك مقاس ممكن يطلع ضيق، ممكن تقيس عرض تيشيرت مريح عندك من تحت الإبط للإبط بالسنتيمتر؟');
    return rule(`حسب طولك ووزنك، المقاس الأقرب لك غالبًا ${size} (تقديري حسب القصّة). متوفر حاليًا في: ${available.map(p=>shortTitle(p,'ar')).join('، ')}. تحب التيشيرت واسع أكثر ولا أقرب للمقاس العادي؟`);
  }
  // Live stock inquiries: never claim stock without the matching active variant.
  const sizeQuery=q.match(/(?:مقاس|سايز|beden|size)\s*(xxl|xl|s|m|l)\b|\b(xxl|xl|s|m|l)\s*(?:متوفر|موجود|var mi|available)\b/);
  if(sizeQuery&&/متوفر|موجود|عندكم|في مقاس|في سايز|available|var mi|var mı/.test(q)){
    const sz=(sizeQuery[1]||sizeQuery[2]).toUpperCase();
    const named=products.filter(p=>[...(names[p.slug]||[]),p.title_ar,p.title_en,p.title_tr].some(n=>n&&q.includes(normalize(n))));
    const chosen=named.length?named:products;
    const available=chosen.filter(p=>p.product_variants.some(v=>v.active&&v.stock_quantity>0&&Object.values(v.option_values).some(x=>x.toUpperCase()===sz)));
    if(ar)return rule(available.length?('مقاس '+sz+' متوفر حاليًا في: '+available.map(p=>shortTitle(p,'ar')).join('، ')+'. تحب نساعدك تختار التصميم؟'):('للأسف مقاس '+sz+' '+(chosen.some(p=>p.product_variants.some(v=>v.active&&Number(v.stock_quantity)===0&&Object.values(v.option_values).some(x=>x.toUpperCase()===sz)))?'خلص':'مش متوفر')+' حاليًا في '+(named.length?'التصميم المطلوب':'التصاميم الموجودة')+'. إن شاء الله نحاول نوفره تاني.'));
    if(tr)return rule(available.length?sz+' beden şu anda mevcut: '+available.map(p=>shortTitle(p,'tr')).join(', '):sz+' beden şu anda stokta yok.');
    return rule(available.length?sz+' is currently available in: '+available.map(p=>shortTitle(p,'en')).join(', '):sz+' is currently out of stock.');
  }
  const priceWords='(?:سعر|السعر|بكام|بكم|كم سعر|كم السعر|الاسعار|اسعار|الاسعار كام|الاسعار كم|كم الاسعار|سعر التيشيرت|سعره|كم سعر التيشيرت|ما هو سعر التيشيرت|قديش|قديش السعر|السعر كم|سعر التيشرت|كم سعر التيشرت|بكم التيشيرت|بكام التيشيرت|كم التيشيرت|price|how much|fiyat|ne kadar)';
  const pricePattern=new RegExp('^'+priceWords+'(?: من فضلك| لو سمحت| كام| كم)?$');
  const selections=products.filter(p=>[...(names[p.slug]||[]),p.title_ar,p.title_en,p.title_tr,p.slug].filter(Boolean).some(n=>{const name=normalize(n);return name&&q.includes(name)&&pricePattern.test(q.replace(name,'').trim());}));
  const generic=pricePattern.test(q)||/^(?:و\s*)?(?:اسعارهما|اسعارهم|اسعارها|اسعاركم|اسعار التيش(?:ي?ر?تات|رتات)|ايه الاسعار|ايش الاسعار|كام الاسعار)$/.test(q);
  if(!generic&&selections.length!==1)return null;
  const chosen=generic?products:selections;
  const priced=chosen.map(p=>({p,label:priceLabel(p,locale)})).filter(x=>x.label);
  if(!priced.length)return null;
  // For a single item with varying prices ask staff rather than pretending a fixed quote.
  if(!generic&&new Set(chosen[0].product_variants.filter(v=>v.active&&v.stock_quantity>0).map(v=>Number(v.price))).size!==1)return null;
  const rows=priced.map(({p,label})=>(priced.length>1?'• ':'')+shortTitle(p,locale)+' — '+label).join('\n');
  if(ar)return rule(`${rows}\n\nالخامة قطن تقيل بقصّة Oversized، والتصميم بالكامل تطريز في الظهر، ولوجو دُثُر مطرّز من الأمام.\nتقدر تشوف التصاميم والمقاسات هنا: ${site}/ar/products`);
  if(tr)return rule(`${rows}\nBeden seçimi için boy ve kilonuzu yazabilirsiniz. ${site}/tr/products`);
  return rule(`${rows}\nSend your height and weight if you need help with sizing. ${site}/en/products`);
}

// A burst of identical approved answers (optionally a greeting) is one conversation turn.
export function isGreeting(s:string){return /^(السلام عليكم|اسلام عليكم|سلام عليكم|السلام عليكم ورحمة الله وبركاته|سلام عليكم ورحمة الله وبركاته|مرحبا|اهلا|اهلا وسهلا|هلا|hello|hi|hey|merhaba|selam)$/.test(normalize(s));}
export function cleanReply(s:string){return s.replace(/^(?:هلا فيك|اهلا بيك|أهلاً بيك|أهلًا بك|حياك الله)[،.!\s🤍]*/u,'').replace(/🤍/gu,'').trim()||s.trim();}
export function groupRuleReply(messages:string[],products:CatalogProduct[],faq:Faq[]=[]):Draft|null {
  if(!messages.length||messages.length>12||messages.some(m=>needsHuman(m)||privateOrUnsupported(m)))return null;
  // Compose a grounded answer for common Arabic catalog + price + local delivery bursts.
  const parts=messages.map(normalize).filter(m=>!isGreeting(m));
  const catalogQuestion=(m:string)=>/^(?:و\s*)?(?:(?:ايه|ايش|شو|وش|ما هي|اي)\s+)?(?:ال)?(?:تيش[ي]?رتات|تشرتات|تيشرتات|تصاميم|تصميمات|موديلات|منتجات)(?:\s+(?:اللي|الى|الي)\s+)?(?:\s*(?:عندكم|عندكو|متوفرة|المتوفرة|موجودة|الحالية))?(?:\s+(?:واسعارهم|واسعارها|واسعارهما|واسعاركم))?$/.test(m);
  const pricesQuestion=(m:string)=>/^(?:و\s*)?(?:اسعارهم|اسعارهما|اسعارها|اسعاركم|سعرهم|السعر|الاسعار|اسعار|بكام|بكم|قديش|كم السعر)$/.test(m);
  const shippingQuestion=(m:string)=>/^(?:و\s*)?(?:(?:هل|في|هل في|عندكم|عندكو)\s+)?(?:توصيل|شحن)(?:\s+(?:لتركيا|داخل تركيا|في تركيا|تركيا|لاسطنبول|داخل اسطنبول|في اسطنبول|اسطنبول))?$/.test(m);
  const istanbul=(m:string)=>/^(?:انا في |انا ب|انا من |داخل |في )?اسطنبول$/.test(m);
  // Common multi-question sizing turn: answer live availability, fit and delivery together.
  // Restrict the deterministic path to these topics; more complex requests still go to the model.
  const joined=parts.join(' ');
  const sizeAndShipping=/مقاسات|المقاس|مقاس/.test(joined)&&/توصيل|شحن/.test(joined)&&/متاح|متوفر|مناسب|اختار|اعرف/.test(joined);
  if(sizeAndShipping&&localeFor(joined)==='ar'&&!/\b(?:xxl|xl|s|m|l)\b|\d|استرجاع|استبدال|خصم|سعر التيشيرت|موديل اخر|مدة|كم يوم|متى|امتى|دفع|طلب|خامة|تطريز|لون/.test(joined)&&!products.some(p=>(names[p.slug]||[]).some(n=>joined.includes(normalize(n))))){
    const sizes=['S','M','L','XL','XXL'];
    const available=sizes.filter(sz=>products.some(p=>p.product_variants.some(v=>v.active&&v.stock_quantity>0&&Object.values(v.option_values).some(x=>x.toUpperCase()===sz))));
    const shipping=faq.find(f=>f.question==='الشحن داخل تركيا');
    if(available.length&&shipping){
      const stockNotes=available.filter(sz=>products.some(p=>!p.product_variants.some(v=>v.active&&v.stock_quantity>0&&Object.values(v.option_values).some(x=>x.toUpperCase()===sz)))).map(sz=>sz+' متاح في بعض التصاميم فقط.');
      return {text:formatCustomerReply('المقاسات المتاحة حاليًا: '+available.join('، ')+'.'+(stockNotes.length?'\n'+stockNotes.join('\n'):'')+'\n\nالقصّة Oversized، ابعتلنا طولك ووزنك وقول لنا تحب التيشيرت واسع أكثر ولا أقرب للمقاس العادي، ونرشح لك المقاس المناسب بشكل تقريبي.\n\n'+cleanReply(shipping.answer)),source:'rule',autoSafe:true};
    }
  }
  const hasCatalog=parts.some(m=>catalogQuestion(m)||pricesQuestion(m));
  const hasShipping=parts.some(shippingQuestion);
  if(parts.length&&(hasCatalog||hasShipping)&&parts.every(m=>catalogQuestion(m)||pricesQuestion(m)||shippingQuestion(m)||(hasShipping&&istanbul(m)))){
    const answers:string[]=[];
    let productLink='';
    if(hasCatalog){const p=ruleReply('السعر',products,faq);if(!p)return null;const linkStart=p.text.indexOf('\nتقدر تشوف');productLink=linkStart>=0?p.text.slice(linkStart).trim():'';answers.push('متوفر عندنا حاليًا التصاميم التالية:\n\n'+(linkStart>=0?p.text.slice(0,linkStart):p.text));}
    if(hasShipping){const local=parts.some(m=>m.includes('اسطنبول'));const approved=faq.find(f=>f.question===(local?'الشحن داخل إسطنبول':'الشحن داخل تركيا'));if(!approved)return null;answers.push(cleanReply(approved.answer));}
    if(productLink)answers.push(productLink);
    return {text:(messages.some(m=>/سلام عليكم/.test(normalize(m)))?'وعليكم السلام ورحمة الله وبركاته.\n\n':'')+answers.join('\n\n'),source:'rule',autoSafe:true};
  }
  // Height and weight often arrive as two consecutive DMs.
  if(messages.length>1&&!messages.some(m=>needsHuman(m)||privateOrUnsupported(m))&&measurements(normalize(messages.join(' ')))){
    const combined=ruleReply(messages.join(' '),products,faq);
    if(combined?.autoSafe)return combined;
  }
  // A stock rule must not swallow other questions in the same message.
  if(messages.some(m=>/مقاس|سايز|size|beden/i.test(m)&&/شحن|توصيل|سعر|دفع|استرجاع|خامة|تطريز|لون|shipping|price|payment|kargo|fiyat/i.test(m)))return null;
  const entries=messages.map(message=>({message,reply:ruleReply(message,products,faq)}));
  if(entries.some(e=>!e.reply?.autoSafe))return null;
  const substantive=entries.filter(e=>!isGreeting(e.message));
  const selected=substantive.length?substantive:entries;
  const replies=[...new Set(selected.map(e=>substantive.length?cleanReply(e.reply!.text):e.reply!.text))];
  if(replies.length>3)return null;
  return {text:replies.join('\n\n').slice(0,1500),source:'rule',autoSafe:true};
}

// Instagram receives plain text. Preserve all facts and separate readable topics,
// even if the model returns one long paragraph. Safe to call more than once.
export function formatCustomerReply(value:string):string {
  let text=value.replace(/\r\n?/g,'\n').replace(/\\n/g,'\n').replace(/[ \t]+$/gm,'').trim();
  // Brand introductions must not mention the city of origin. Preserve delivery/location facts.
  text=text.replace(/(?:[،,]\s*)?(?:بدأنا|بدانا|بدأ|بدا|انطلقنا|انطلق|تأسس|تأسسنا)\s+(?:من|في)\s+(?:إسطنبول|اسطنبول|إستانبول|استانبول|Istanbul)(?=[.،,!؟\s]|$)/giu,'').replace(/\b(?:we |DUTHUR )?(?:started|was founded|launched|originated) in Istanbul\b[,.]?\s*/gi,'').trim();
  // Separate a greeting from the answer, without adding a greeting.
  text=text.replace(/^(وعليكم السلام ورحمة الله وبركاته|وعليكم السلام ورحمة الله|وعليكم السلام)(?:[،.!؟][ \t]+|[ \t]+(?!ورحمة|رحمة|وبركاته|بركاته))(?=\S)/u,'$1.\n\n');
  // Quoted product/price lists commonly produced by the model.
  const money=String.raw`(?:[0-9٠-٩۰-۹]+(?:[.,][0-9٠-٩۰-۹]+)?\s*(?:₺|TL\b|TRY\b|ليرة(?: تركية)?|ليره))`;
  const item=new RegExp(String.raw`(?:و\s*)?[«“"]([^»”"\n]{1,95})[»”"]\s*(?:(?:بـ?|السعر|سعره)\s*|[—–:-]\s*)?(`+money+String.raw`)`,'gu');
  if([...text.matchAll(item)].length>=2){
    text=text.replace(new RegExp(String.raw`[ \t]*(?:[،,]\s*)?(`+item.source+String.raw`)`,'gu'),(_all,_full,name,price)=>'\n• '+name+' — '+price);
  }
  // Separate topic sentences; do not split inside URLs, decimals or names.
  text=text.replace(/([.!؟])[\t ]+(?=(?:الشحن|التوصيل|بالنسبة للشحن|بالنسبة للتوصيل|الخامة|التطريز|طريقة الطلب|الدفع|للطلب|للغسيل|تقدر تشوف|يمكنك الاطلاع|لو تحب|إذا حابب)(?:\s|$))/gu,'$1\n\n');
  // Split shipping destinations when the previous phrase ends in a price.
  text=text.replace(new RegExp('('+money+')\\s*[،,]\\s*(?:و\\s*)?(?=(?:إلى|الى|لباقي|خارج|داخل|باقي|لكل|في باقي)\\s)','gu'),'$1\n');
  // Break every complete sentence into a readable paragraph; preserve URLs, decimals,
  // existing bullet groups and abbreviations. Short one-sentence answers remain short.
  text=text.split('\n').map(line=>{
    if(/^https?:\/\//i.test(line))return line;
    if(/^\s*(?:•|[-–]|\d+[.)]\s)/u.test(line))return line.replace(/([.!؟])\s+(?=(?:تقدر|يمكنك|تقدروا|لو تحب|إذا|الشحن|التوصيل|الدفع|الخامة|للطلب|You can|Shipping|Delivery|Payment)\s)/giu,'$1\n\n');
    return line.replace(/([.!؟؛?!。])[\t ]+(?=[\p{L}\p{N}«“])/gu,'$1\n\n');
  }).join('\n');
  // Move price lists onto separate lines, including comma-separated unquoted items.
  text=text.replace(new RegExp('('+money+')\\s*[,،]\\s*(?:و\\s*)?(?=[^\\n]{1,80}(?:—|–|:)\\s*'+money+')','gu'),'$1\n');
  // Separate the shipping destinations and their prices even in comma-free copied text.
  text=text.replace(new RegExp('('+money+')[.،,]?\\s+(?:و\\s*)?(?=(?:داخل|خارج|إلى|الى|لباقي|باقي)\\s)','gu'),'$1\n');
  // Each link is visually detached from the answer. No Markdown link syntax.
  text=text.replace(/[ \t]+(?=https?:\/\/)/gu,'\n\n').replace(/([^\n])\n(?=https?:\/\/)/gu,'$1\n\n');
  text=text.replace(/\n(?=• )/g,(m,offset,whole)=>offset>0&&whole[offset-1]!== '\n'&& !/(?:^|\n)• [^\n]*$/.test(whole.slice(0,offset))?'\n\n':m);
  return text.replace(/:\n(?=• )/g,':\n\n').replace(/[ \t]*\n[ \t]*/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

/** Low-cost factual fallback: never guess when AI is temporarily unavailable. */
export function routineFallback(message:string,products:CatalogProduct[],faq:Faq[],context:string[]=[]):Draft {
  const q=normalize(message),locale=localeFor(message.match(/[\p{L}]/u)?message:context.join(' '));
  const exact=ruleReply(message,products,faq);if(exact)return exact;
  const ar=locale==='ar';
  const topics: [RegExp,string][]=[
    [/شحن|توصيل|shipping|delivery|kargo/,'الشحن داخل تركيا'],
    [/دفع|الدفع|payment|odeme|ödeme/,'طريقة الدفع'],
    [/مكان|محل|عنوان المحل|location|nerede/,'مكان المحل'],
    [/واتساب|whatsapp/,'واتساب'],
    [/تطريز خاص|طباعة|على الطلب|لوجو|لوغو|شعار|custom embroidery|logo|özel nakış/,'طباعة وتطريز حسب الطلب'],
    [/غسيل|غسل|wash|yıkama/,'العناية والغسيل'],
    [/طريقة الطلب|كيف اطلب|ازاي اطلب|عايز اطلب|بدي اطلب|احجز|حجز|how to order/,'طريقة الطلب'],
    [/مقاس|مقاسات|size|beden/,'اختيار المقاس'],
    [/خامة|قماش|material|fabric/,'الخامة والتطريز'],
    [/لون|الوان|color|renk/,'ألوان التيشيرت'],
  ];
  const parts:string[]=[];
  if(ar){
    if(/سعر|اسعار|بكام|بكم|قديش|تصاميم|تيشرتات|تيشيرتات/.test(q)){
      const price=ruleReply('السعر',products,faq);if(price)parts.push(price.text);
    }
    for(const [pattern,topic] of topics){
      if(pattern.test(q)){
        const f=faq.find(x=>x.question===topic);if(f&&!manualOnlyFaq(f))parts.push(cleanReply(f.answer));
      }
    }
  }
  if(!parts.length)parts.push(ar?'ممكن توضح لنا استفسارك أكثر أو تبعت اسم التصميم اللي تقصده؟':locale==='tr'?'Sorunuzu biraz daha açabilir misiniz? Hangi tasarım hakkında bilgi almak istersiniz?':'Could you clarify what you would like to know, or which design you mean?');
  return {text:formatCustomerReply([...new Set(parts)].join('\n\n')).slice(0,1500),source:'rule',autoSafe:true};
}

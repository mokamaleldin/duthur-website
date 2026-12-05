export type CatalogProduct = {
  slug: string; title_ar: string; title_en: string; title_tr: string; base_price: number;
  description_ar?: string; description_en?: string; description_tr?: string;
  material_fit_ar?: string; material_fit_en?: string; material_fit_tr?: string;
  size_chart?: unknown;
  product_variants: { option_values: Record<string,string>; price: number; stock_quantity: number; active: boolean }[];
};
export type Faq = { question: string; aliases: string[]; answer: string };
export type Draft = { text: string; source: 'rule' | 'ai' | 'review'; autoSafe: boolean };
const site = 'https://www.duthur.co';
const normalize = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[\u064b-\u065f\u0640]/g, '').replace(/[أإآ]/g,'ا').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
export function ruleReply(message: string, products: CatalogProduct[], faq: Faq[] = []): Draft | null {
  const q = normalize(message);
  const ar = /[\u0600-\u06ff]/.test(q);
  const tr = !ar && /^(merhaba|selam|site|fiyat|ne kadar|web sitesi)/.test(q);
  const locale = ar ? 'ar' : tr ? 'tr' : 'en';
  const rule = (text: string): Draft => ({ text, source: 'rule', autoSafe: true });
  if (/^(السلام عليكم|سلام عليكم|السلام عليكم ورحمة الله وبركاته|مرحبا|اهلا|hello|hi|hey|merhaba|selam)$/.test(q)) return rule(ar ? 'وعليكم السلام، أهلًا بيك في دُثُر! أنا المساعد الآلي، كيف أقدر أساعدك؟' : tr ? 'Merhaba! DUTHUR otomatik asistanıyım. Nasıl yardımcı olabilirim?' : 'Hi! I’m DUTHUR’s automated assistant. How can I help?');
  if (/^(لينك|لينك الموقع|رابط الموقع|الموقع|website|website link|site|web sitesi)$/.test(q)) return rule(ar ? 'تقدر تشوف كل التصميمات على موقعنا: '+site+'/ar/products' : tr ? 'Tüm tasarımlar: '+site+'/tr/products' : 'Explore our designs: '+site+'/en/products');
  // User-approved static answers are used only for exact normalized matches.
  const matched = faq.filter(entry => [entry.question,...entry.aliases].some(value => normalize(value) === q));
  if (matched.length === 1 && matched[0].answer.trim()) return rule(matched[0].answer.trim());
  const price = /(?:سعر|بكام|بكم|كم سعر|كم السعر|price|how much|fiyat|ne kadar)/.test(q);
  if (!price) return null;
  // Only exact, narrow product-name + price requests are eligible for automatic reply.
  const matches = products.filter(p => [p.title_ar,p.title_en,p.title_tr,p.slug].filter(Boolean).some(n => {
    const name = normalize(n);
    if (!name || !q.includes(name)) return false;
    const rest = q.replace(name,'').trim();
    return /^(سعر|السعر|بكام|بكم|كم سعر|كم السعر|price|how much|fiyat|ne kadar)( من فضلك| لو سمحت)?$/.test(rest);
  }));
  if (matches.length !== 1) return null;
  const p = matches[0], variants = p.product_variants.filter(v => v.active && v.stock_quantity > 0);
  if (!variants.length) return null;
  const prices = [...new Set(variants.map(v=>Number(v.price)))];
  if (prices.length !== 1 || !Number.isFinite(prices[0])) return null;
  const title = p['title_'+locale as 'title_ar'|'title_en'|'title_tr'];
  const link = site+'/'+locale+'/products/'+encodeURIComponent(p.slug);
  return rule(ar ? `سعر ${title} حاليًا ${prices[0]} ليرة تركية. تقدر تشوف التفاصيل والمقاسات هنا: ${link}` : tr ? `${title} fiyatı: ${prices[0]} TL. ${link}` : `${title} is currently ${prices[0]} TRY. Details and sizes: ${link}`);
}

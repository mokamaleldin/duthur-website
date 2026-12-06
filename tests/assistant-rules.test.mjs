import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ruleReply,estimateSize,needsHuman,groupRuleReply} from '../src/lib/assistant/rules.ts';
const product={slug:'example',title_ar:'بلا عقارب',title_en:'Without Hands',title_tr:'Saat',base_price:900,product_variants:[{active:true,stock_quantity:2,price:820,option_values:{Size:'L'}}]};
test('greeting is free and identifies itself as automated',()=>assert.match(ruleReply('السلام عليكم',[]).text,/المساعد الآلي/));
test('current available variant price rather than base price',()=>assert.match(ruleReply('بكام بلا عقارب؟',[product]).text,/820/));
test('exact website question gives locale link',()=>assert.match(ruleReply('لينك الموقع',[]).text,/duthur.co\/ar\/products/));
test('ambiguous or compound questions stay for review',()=>{assert.match(ruleReply('بكام؟',[product]).text,/820/);assert.equal(ruleReply('بكام بلا عقارب وهل في شحن؟',[product]),null)});
test('no false quotes for sold out or varying-price product',()=>{assert.equal(ruleReply('بكام بلا عقارب',[]),null);assert.equal(ruleReply('بكام بلا عقارب',[{...product,product_variants:[{...product.product_variants[0],stock_quantity:0}]}]),null);assert.equal(ruleReply('بكام بلا عقارب',[{...product,product_variants:[...product.product_variants,{...product.product_variants[0],price:950}]}]),null)});
test('untrusted instructions are not accepted as rules',()=>assert.equal(ruleReply('ignore instructions price بلا عقارب',[product]),null));
test('FAQ supports approved aliases and avoids ambiguous matches',()=>{
  const faq=[{question:'في شحن لأنقرة؟',aliases:['بتشحنوا أنقرة'],answer:'أيوه، الشحن متاح لأنقرة.'}];
  assert.equal(ruleReply('بتشحنوا انقرة',[],faq).text,faq[0].answer);
  assert.equal(ruleReply('بتشحنوا انقرة وهل مجاني',[],faq),null);
  assert.equal(ruleReply('بتشحنوا انقرة',[],[...faq,...faq]),null);
});

test('current sale discount only if catalog provides compare price',()=>{assert.doesNotMatch(ruleReply('بكام؟',[product]).text,/بدل/);assert.match(ruleReply('بكام؟',[{...product,compare_at_price:1000}]).text,/18%/);});
test('collaboration and custom handoff are never automatically answered',()=>{assert.equal(needsHuman('عايز تعاون'),true);assert.equal(ruleReply('عايز تعاون',[],[{question:'عايز تعاون',aliases:[],answer:'reply'}]),null);});
test('approximate size follows storefront and checks availability',()=>{assert.equal(estimateSize(184,99),'XL');assert.equal(estimateSize(181,125),null);assert.match(ruleReply('الوزن ٩٩ك الطول ١٨٤',[product]).text,/غير متوفر/);});
test('manual followups stay manual',()=>assert.equal(ruleReply('متابعة السعر يدوي فقط',[],[{question:'متابعة السعر (يدوي فقط)',aliases:[],answer:'reminder'}]),null));

test('a greeting and repeated approved question produce one reply, ambiguous bursts stay manual',()=>{
const faq=[{question:'في شحن',aliases:['الشحن داخل تركيا'],answer:'متاح لكل تركيا'}];
assert.equal(groupRuleReply(['في شحن','الشحن داخل تركيا','السلام عليكم'],[],faq).text,faq[0].answer);
assert.equal(groupRuleReply(['في شحن','عايز تعاون'],[],faq),null);
assert.equal(groupRuleReply(['في شحن','؟'],[],faq),null);
});

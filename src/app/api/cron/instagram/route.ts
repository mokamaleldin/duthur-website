import { timingSafeEqual } from 'node:crypto';
import { testAiConnection, answerConversation, getCatalog } from '@/lib/assistant/agent';
import { serviceClient } from '@/lib/assistant/server';
import { groupRuleReply } from '@/lib/assistant/rules';
import { syncInstagramInbox } from '@/lib/assistant/instagram';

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
    const result = await syncInstagramInbox(body.checkOnly === true ? undefined : Date.now() - 15*60_000);
    console.info('Instagram scheduled sync completed', result);
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const reason = error instanceof Error && /^(Instagram credentials not configured|Assistant settings could not be loaded|Instagram could not return conversations. Check permissions and token.|Unexpected response from Instagram|Catalog unavailable|Could not save messages to the inbox.|The operation was aborted due to timeout)$/.test(error.message) ? error.message : 'Unexpected upstream error';
    console.error('Instagram scheduled sync failed', { reason });
    return Response.json({ ok: false, error: 'Instagram sync failed' }, { status: 502 });
  }
}

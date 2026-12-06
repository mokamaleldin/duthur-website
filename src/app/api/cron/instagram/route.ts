import { timingSafeEqual } from 'node:crypto';
import { syncInstagramInbox } from '@/lib/assistant/instagram';

export const runtime = 'nodejs';
export const maxDuration = 60;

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
    const result = await syncInstagramInbox(body.checkOnly === true ? undefined : Date.now() - 120_000);
    console.info('Instagram scheduled sync completed', result);
    return Response.json({ ok: true, ...result });
  } catch {
    console.error('Instagram scheduled sync failed');
    return Response.json({ ok: false, error: 'Instagram sync failed' }, { status: 502 });
  }
}

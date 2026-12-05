import 'server-only';
import { createClient as createSupabase } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

export async function adminClient() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return null;
  const { data } = await client.from('profiles').select('role').eq('id', user.id).maybeSingle();
  return data?.role === 'admin' ? client : null;
}

export function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Server Supabase credentials not configured');
  return createSupabase(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export function instagramConfigured() {
  return Boolean(process.env.INSTAGRAM_APP_SECRET && process.env.INSTAGRAM_VERIFY_TOKEN &&
    process.env.INSTAGRAM_ACCESS_TOKEN && process.env.INSTAGRAM_ACCOUNT_ID && process.env.INSTAGRAM_GRAPH_VERSION &&
    process.env.SUPABASE_SERVICE_ROLE_KEY);
}

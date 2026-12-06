alter table public.assistant_messages add column if not exists followup_replies jsonb not null default '[]'::jsonb check (jsonb_typeof(followup_replies) = 'array');

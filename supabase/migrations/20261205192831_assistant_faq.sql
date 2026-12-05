alter table public.assistant_settings add column faq jsonb not null default '[]'::jsonb;
alter table public.assistant_settings add constraint assistant_faq_array check (
  case when jsonb_typeof(faq) = 'array' then jsonb_array_length(faq) <= 30 else false end
);
alter table public.assistant_settings add column auto_ai_faq boolean not null default false;

# DUTHUR Instagram assistant — first release

Admin: /admin/assistant. No public storefront change, TikTok integration, or automatic order creation.
Default: all automation and paid AI disabled; basic rules are free and can be tested in admin.

1. Apply the additive migration `20261205191954_instagram_assistant.sql` to the DUTHUR Supabase project.
2. Deploy the branch to a preview. Use the existing admin session and verify the assistant page; test product prices against the website.
3. In Meta for Developers, create/configure Instagram API with Instagram Login for the DUTHUR professional account. Grant `instagram_business_basic` and `instagram_business_manage_messages`, add the account as authorized, and complete any required review. Check current Meta documentation for supported Graph API versions.
4. Add server-only environment variables from .env.example to the hosting project. Never paste credentials into git, chat or client-side envs. Use a random verification token.
5. Set webhook URL to https://www.duthur.co/api/webhooks/instagram and enter the matching verification token. Subscribe to the messages webhook and subscribe the account. Deploy to production only after review.
6. Send a test DM from an external Instagram account, check inbox, generate draft and manually send. Keep auto rules off until satisfied. The configured badge checks env presence, not successful connection.
7. Optionally add an OpenAI API key and switch on AI drafts. The server reserves a conservative maximum per request in an atomic monthly budget; max $5 reserved, no automatic retries. Budget is a local safety limit based on model pricing, not a billing guarantee. Model and rates must be rechecked if pricing changes. Reserve is not refunded on failure. AI drafts are user-reviewed, not automatically sent.
8. Automatic rules only handle simple greeting, link and unambiguous single-price product requests. They are off by default. The signed webhook ignores echoes and duplicate message IDs. Manual delivery is restricted to the 24-hour reply window. An ambiguous send is marked uncertain rather than retried.
9. Before enabling AI on real customer messages, verify privacy disclosures and minimize/avoid personal data in conversations. Set API project budgets and alerts. No order, payment or reservation is confirmed by the assistant; direct customers to the existing checkout.

Future: authenticated order lookup, verified reservation/order workflow, full conversation grouping, automated AI replies after evaluation, analytics and retention policy.

Approved FAQs can be edited on the assistant page (up to 30 entries, each with alternate phrasings). Exact matching is free. Optional AI FAQ matching selects only an existing approved answer and participates in the same $5 monthly reserve gate; unknown/free-form requests remain for review. Both sending settings are disabled initially. An incoming message is persisted before automatic processing, so a failed background send remains in the inbox.

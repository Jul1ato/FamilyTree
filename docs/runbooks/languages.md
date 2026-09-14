# Supported languages

Dutch (`nl`), English (`en`) and Polish (`pl`) are resolved in `apps/web/lib/i18n/locales.ts`. Keep the locale validator, database checks and language controls aligned when adding a language.

Interface and email copy is static: opening a screen or sending an authentication email does not call a translation model. The Polish dictionaries mirror the English keys and interpolation placeholders; the locale tests enforce parity.

## Emails

- Auth hooks use the profile preference for password recovery, sign-in links, address changes and reauthentication. The signup hook accepts only a validated locale from signup metadata because the profile may not yet exist. Lookup failures retain the Dutch fallback.
- The profile creation trigger stores that validated signup locale. Existing preferences and the default remain unchanged.
- Invitations and share-link emails use the sender's selected language, as before.
- Weekly digests, stories and unsubscribe pages use the recipient's profile preference. Generated summaries and stories request that language; the existing model-failure behavior remains in place.
- HTML language tags, plain-text parts, verification URLs, codes and link-expiry copy are covered in tests. Tests mock delivery; they do not email family members.

Apply `202609141000_polish_locale.sql` before enabling the Polish selector. It also allows Polish in stored hint explanations and research runs. `supabase/tests/polish-locale.sql` verifies profile creation and updates inside a transaction that rolls back.

## Historical content

The authenticated translation endpoint accepts English or Polish targets. It translates notes and event prose only for display, preserves source records and editing values, and offers an original-text toggle. Target language and source text are part of the cache key. Errors show the source and a retry option.

Translations use the configured AI provider and can incur token charges. The cache is held only in the mounted person panel, so reopening a panel can generate a new charge. There are per-user minute and daily limits, but these are request limits, not a global dollar budget. Never describe them as a billing cap.

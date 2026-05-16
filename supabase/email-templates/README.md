# Supabase Email Templates

Bilingual (NL + EN) HTML templates for every auth email Supabase sends.
Each file mirrors a tab in Supabase Dashboard → **Authentication → Email Templates**.

## Paste-in checklist

For each file below: open the matching template tab, replace the **Subject**
and the **Message** body, then **Save**.

| File | Template tab | Subject |
|---|---|---|
| [confirm-signup.html](confirm-signup.html) | Confirm signup | `Bevestig uw e-mail · Confirm your email — Stamboom` |
| [magic-link.html](magic-link.html) | Magic Link | `Uw inloglink · Your sign-in link — Stamboom` |
| [reset-password.html](reset-password.html) | Reset Password | `Wachtwoord opnieuw instellen · Reset your password — Stamboom` |
| [change-email.html](change-email.html) | Change Email Address | `Bevestig nieuw e-mailadres · Confirm your new email — Stamboom` |
| [reauthentication.html](reauthentication.html) | Reauthentication | `Bevestigingscode · Confirmation code — Stamboom` |

## Variables available

Supabase substitutes Go-template variables at send time:

- `{{ .ConfirmationURL }}` — the action link (already includes token + redirect)
- `{{ .Token }}` — 6-digit OTP (used in reauth)
- `{{ .Email }}` — recipient address
- `{{ .NewEmail }}` — only in Change Email template
- `{{ .SiteURL }}` — your configured site URL

## Why bilingual

Supabase has no per-user locale, so the same template is sent to everyone.
Stacking NL then EN means a Dutch-speaking aunt and an English-speaking
cousin both get a readable email without us having to maintain two
separate template sets per language.

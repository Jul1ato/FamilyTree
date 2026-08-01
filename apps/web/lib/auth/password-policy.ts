/**
 * Minimum password length, in one place.
 *
 * Must stay >= the hosted Supabase setting (Authentication → Providers →
 * Email → Minimum password length, currently 12). If the app validates
 * anything lower, users pass the form and then get a raw GoTrue error
 * ("Password should be at least 12 characters.") on submit — which reads
 * as a broken form rather than a password rule.
 *
 * Plain module (no `server-only`) so the client forms can import it and
 * enforce the same number the server does.
 */
export const MIN_PASSWORD_LENGTH = 12;

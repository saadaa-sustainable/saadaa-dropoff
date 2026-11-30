import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Schema is chosen at runtime, so the client is typed for any schema.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, string, string>;
let client: Client | null = null;

/**
 * Server-only client with the secret key. The tables deny every browser key.
 * SUPABASE_SCHEMA: "dropoff" in the shared shopify-product-lister project; defaults to
 * "public" (the original saadaa-dropoff-dashboard project).
 */
export function db(): Client {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) {
      throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set (see .env.example).');
    }
    const schema = process.env.SUPABASE_SCHEMA || 'public';
    client = createClient(url, key, { db: { schema }, auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}

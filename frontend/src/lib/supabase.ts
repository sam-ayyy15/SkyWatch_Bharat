import { PostgrestClient } from "@supabase/postgrest-js"

// Public, read-only database access. The dashboard only reads, so it uses Supabase's
// query client (the part of supabase-js that talks to the REST API) without the auth,
// storage and realtime clients it would never call. The publishable key can only
// SELECT (Row Level Security); the service-role key never reaches the browser.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

if (!url || !key) {
  throw new Error("VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must be set (see .env.example)")
}

export const supabase = new PostgrestClient(`${url.replace(/\/$/, "")}/rest/v1`, {
  headers: { apikey: key },
})

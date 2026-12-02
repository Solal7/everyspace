// The one place the page learns which Supabase project to sign in against. Both values are PUBLIC (the anon key only opens what
// row-level security allows); the service role key lives in the server's environment and never in a file served here.
// To point the page at another project, set window.EVERYSPACE_CONFIG before this module loads, e.g. in a script tag:
//   window.EVERYSPACE_CONFIG = { supabaseUrl: 'https://<staging-ref>.supabase.co', supabaseAnonKey: '<staging anon key>' };
const DEFAULTS = {
  supabaseUrl: 'https://hnzcwfvxpfsyjpbebevp.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhuemN3ZnZ4cGZzeWpwYmViZXZwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ3OTc1OTQsImV4cCI6MjExMDM3MzU5NH0.1f_cTQkLdy4_yph68M-AcTNhbEfmPtMotia-zZPoDCE',
  apiPath: '../api/admin', // relative to /admin/
  notFoundPath: '../404.html',
};
const w = /** @type {any} */ (globalThis);
export const config = Object.freeze({ ...DEFAULTS, ...(w.EVERYSPACE_CONFIG && typeof w.EVERYSPACE_CONFIG === 'object' ? w.EVERYSPACE_CONFIG : {}) });

/** The signed-in user's access token, or null (no library, no session, or any failure). */
export async function accessToken() {
  try {
    if (!w.supabase) return null;
    const sb = w.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    const { data } = await sb.auth.getSession();
    return data?.session?.access_token ?? null;
  } catch { return null; }
}

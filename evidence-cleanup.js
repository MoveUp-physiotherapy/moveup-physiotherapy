// Deletes check-in photos and exact locations when their storage time has passed.
// The database clears the locations, names the photo files that must go, and confirms a deletion only when the file
// is really gone (see purge_visit_evidence in supabase/migrations). A run that fails is repeated the next hour.
const BUCKET = "visit-check-ins";

export async function deleteExpiredEvidence(env) {
  const base = env.SUPABASE_URL?.replace(/\/+$/, "");
  const secret = env.SUPABASE_SECRET_KEY;
  if (!base || !secret) throw new Error("Evidence clean-up is not configured.");

  const call = async (method, path, body) => {
    // Supabase wants new secret keys in apikey only. Older service keys are tokens and go in both headers.
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { apikey: secret, "Content-Type": "application/json", ...(secret.startsWith("eyJ") ? { Authorization: `Bearer ${secret}` } : {}) },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`Evidence clean-up failed: ${method} ${path} answered ${response.status}`);
    return response.json();
  };
  const purge = () => call("POST", "/rest/v1/rpc/purge_visit_evidence", {});

  let deleted = 0;
  let files = await purge();
  // At most 100 files a round. Ten rounds stay far below the request limit of the free plan.
  for (let round = 0; files.length && round < 10; round++) {
    await call("DELETE", `/storage/v1/object/${BUCKET}`, { prefixes: files });
    const left = await purge();
    if (files.every(name => left.includes(name))) throw new Error("Evidence clean-up failed: the storage service did not delete the files.");
    deleted += files.length;
    files = left;
  }
  return deleted;
}

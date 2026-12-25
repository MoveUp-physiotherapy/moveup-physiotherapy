// Shared by the server functions (staff-api.js, setup-api.js, places-api.js). They need the secret key, so they never run in the browser.
export class ApiError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

export const json = (data, status) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

// Refuses other websites and anything that is not JSON.
export function checkRequest(request) {
  if (request.method !== "POST") throw new ApiError(405, "Method not allowed");
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) throw new ApiError(403, "Forbidden");
  if (!request.headers.get("Content-Type")?.includes("application/json")) throw new ApiError(415, "JSON required");
}

export async function readBody(request) {
  const raw = await request.text();
  if (raw.length > 5000) throw new ApiError(413, "Request too large");
  try { return JSON.parse(raw); } catch { throw new ApiError(400, "JSON required"); }
}

export async function limit(env, key) {
  if (env.BOOKING_LIMITER && !(await env.BOOKING_LIMITER.limit({ key })).success) {
    throw new ApiError(429, "Too many requests. Please wait one minute.");
  }
}

export function connect(env, failed) {
  const base = env.SUPABASE_URL?.replace(/\/+$/, "");
  const secret = env.SUPABASE_SECRET_KEY;
  if (!base || !secret) throw new ApiError(503, "The login service is not configured.");

  const call = async (path, { method = "POST", body, token } = {}) => {
    // Supabase wants new secret keys in apikey only. Older service keys are tokens and go in both headers.
    const bearer = token || (secret.startsWith("eyJ") ? secret : "");
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { apikey: secret, "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: body && JSON.stringify(body)
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* an error page, handled by the status */ }
    return { ok: response.ok, status: response.status, data };
  };

  return {
    call,
    async rpc(name, body) {
      const result = await call(`/rest/v1/rpc/${name}`, { body });
      if (result.ok) return result.data;
      const code = result.data?.code;
      if (code === "42501") throw new ApiError(403, result.data.message);
      if (code === "22023" || code === "23514") throw new ApiError(400, result.data.message);
      throw new ApiError(502, failed);
    },
    // The id of the person who sent the request.
    async signedIn(request) {
      const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
      if (!token) throw new ApiError(401, "Please sign in again.");
      const user = await call("/auth/v1/user", { method: "GET", token });
      if (!user.ok || !user.data?.id) throw new ApiError(401, "Please sign in again.");
      return user.data.id;
    },
    // Makes a user, then runs `save`. If that fails the user is removed, because a login without a record is useless and blocks the email.
    async withNewUser(email, password, save) {
      const created = await call("/auth/v1/admin/users", { body: { email, password, email_confirm: true } });
      if (!created.ok) {
        if (created.data?.error_code === "email_exists") throw new ApiError(409, "This email already has a login.", "has_login");
        throw new ApiError(502, "Could not create the login. Please try again.");
      }
      try { await save(created.data.id); } catch (error) {
        await call(`/auth/v1/admin/users/${created.data.id}`, { method: "DELETE" });
        throw error;
      }
      return created.data.id;
    }
  };
}

// One more account for a person who already has a login. Nobody signs in with this address or password:
// the person signs in with their own email, and places-api.js opens this account for them.
export const extraAccount = () => ({
  email: `account-${crypto.randomUUID()}@accounts.twochai.com`,
  password: `${crypto.randomUUID()}${crypto.randomUUID()}`
});

export async function answer(work) {
  try { return await work(); } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status);
    console.error("server request failed", error?.message);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}

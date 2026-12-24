import { isPhone, PHONE_ERROR } from "./src/lib/phone.js";

// Creates staff logins and temporary passwords. This runs on the server because it needs the secret key.
const roles = ["receptionist", "clinical_therapist", "visiting_therapist"];

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// No letters or digits that look alike, because people read this password from a phone.
export function temporaryPassword() {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  const picked = [];
  while (picked.length < 12) {
    for (const byte of crypto.getRandomValues(new Uint8Array(24))) {
      // Bytes past the last full set would make the first letters more likely.
      if (byte < 256 - (256 % letters.length) && picked.length < 12) picked.push(letters[byte % letters.length]);
    }
  }
  return `${picked.slice(0, 4).join("")}-${picked.slice(4, 8).join("")}-${picked.slice(8).join("")}`;
}

export async function handleStaffRequest(request, env) {
  const url = new URL(request.url);
  const base = env.SUPABASE_URL?.replace(/\/+$/, "");
  const secret = env.SUPABASE_SECRET_KEY;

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
  const rpc = async (name, body) => {
    const result = await call(`/rest/v1/rpc/${name}`, { body });
    if (result.ok) return;
    const code = result.data?.code;
    if (code === "42501") throw new ApiError(403, result.data.message);
    if (code === "22023" || code === "23514") throw new ApiError(400, result.data.message);
    throw new ApiError(502, "Could not save the team member. Please try again.");
  };

  try {
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed");
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw new ApiError(403, "Forbidden");
    if (!request.headers.get("Content-Type")?.includes("application/json")) throw new ApiError(415, "JSON required");
    if (!base || !secret) throw new ApiError(503, "The staff service is not configured.");
    const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token) throw new ApiError(401, "Please sign in again.");

    const user = await call("/auth/v1/user", { method: "GET", token });
    const actor = user.ok && user.data?.id;
    if (!actor) throw new ApiError(401, "Please sign in again.");
    if (env.BOOKING_LIMITER && !(await env.BOOKING_LIMITER.limit({ key: `staff:${actor}` })).success) {
      throw new ApiError(429, "Too many requests. Please wait one minute.");
    }

    const raw = await request.text();
    if (raw.length > 5000) throw new ApiError(413, "Request too large");
    let body;
    try { body = JSON.parse(raw); } catch { throw new ApiError(400, "JSON required"); }
    const password = temporaryPassword();

    if (url.pathname === "/api/staff/password") {
      const target = body?.user_id;
      if (typeof target !== "string" || !/^[0-9a-f-]{36}$/i.test(target)) throw new ApiError(400, "Choose a team member.");
      await rpc("staff_admin_check", { p_actor: actor, p_user_id: target });
      const changed = await call(`/auth/v1/admin/users/${target}`, { method: "PUT", body: { password } });
      if (!changed.ok) throw new ApiError(502, "Could not change the password. Please try again.");
      await rpc("staff_admin_password_issued", { p_actor: actor, p_user_id: target });
      return json({ password }, 200);
    }

    if (url.pathname !== "/api/staff") throw new ApiError(404, "Not found");
    const name = typeof body?.full_name === "string" ? body.full_name.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    if (name.length < 2 || name.length > 100) throw new ApiError(400, "Enter the full name.");
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address.");
    if (phone && !isPhone(phone)) throw new ApiError(400, PHONE_ERROR);
    if (!Array.isArray(body.roles) || !body.roles.length || !body.roles.every(role => roles.includes(role))) throw new ApiError(400, "Choose at least one role.");

    await rpc("staff_admin_check", { p_actor: actor });
    const created = await call("/auth/v1/admin/users", { body: { email, password, email_confirm: true } });
    if (!created.ok) {
      if (created.data?.error_code === "email_exists") throw new ApiError(409, "This email already has a login. Use another email.");
      throw new ApiError(502, "Could not create the login. Please try again.");
    }
    try {
      await rpc("staff_admin_register", { p_actor: actor, p_user_id: created.data.id, p_full_name: name, p_phone: phone, p_roles: body.roles });
    } catch (error) {
      // Without a team record the login is useless and would block this email.
      await call(`/auth/v1/admin/users/${created.data.id}`, { method: "DELETE" });
      throw error;
    }
    return json({ id: created.data.id, password }, 201);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    console.error("staff request failed", error?.message);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}

const json = (data, status) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

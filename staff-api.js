import { answer, ApiError, checkRequest, connect, extraAccount, json, limit, readBody } from "./server.js";
import { isPhone, PHONE_ERROR } from "./src/lib/phone.js";

// Creates staff logins and temporary passwords. This runs on the server because it needs the secret key.
const roles = ["receptionist", "clinical_therapist", "visiting_therapist"];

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

export const handleStaffRequest = (request, env) => answer(async () => {
  checkRequest(request);
  const { pathname } = new URL(request.url);
  const { call, rpc, signedIn, withNewUser } = connect(env, "Could not save the team member. Please try again.");
  const actor = await signedIn(request);
  await limit(env, `staff:${actor}`);
  const body = await readBody(request);
  const password = temporaryPassword();

  if (pathname === "/api/staff/password") {
    const target = body?.user_id;
    if (typeof target !== "string" || !/^[0-9a-f-]{36}$/i.test(target)) throw new ApiError(400, "Choose a team member.");
    await rpc("staff_admin_check", { p_actor: actor, p_user_id: target });
    const changed = await call(`/auth/v1/admin/users/${target}`, { method: "PUT", body: { password } });
    if (!changed.ok) throw new ApiError(502, "Could not change the password. Please try again.");
    await rpc("staff_admin_password_issued", { p_actor: actor, p_user_id: target });
    return json({ password }, 200);
  }

  if (pathname !== "/api/staff") throw new ApiError(404, "Not found");
  const name = typeof body?.full_name === "string" ? body.full_name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  if (name.length < 2 || name.length > 100) throw new ApiError(400, "Enter the full name.");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address.");
  if (phone && !isPhone(phone)) throw new ApiError(400, PHONE_ERROR);
  if (!Array.isArray(body.roles) || !body.roles.length || !body.roles.every(role => roles.includes(role))) throw new ApiError(400, "Choose at least one role.");
  const person = { p_actor: actor, p_full_name: name, p_phone: phone, p_roles: body.roles };

  await rpc("staff_admin_check", { p_actor: actor });
  // The person already works in another clinic or alone. They keep their password and get this clinic as one more account.
  if (body.use_existing === true) {
    const found = await rpc("staff_admin_find_login", { p_actor: actor, p_email: email });
    if (!found.user_id) throw new ApiError(400, "This email has no login yet.");
    if (found.in_team) throw new ApiError(409, "This person is already in your team.");
    const extra = extraAccount();
    const id = await withNewUser(extra.email, extra.password, user => rpc("staff_admin_register_linked", { ...person, p_user_id: user, p_login: found.user_id }));
    return json({ id }, 201);
  }
  try {
    const id = await withNewUser(email, password, user => rpc("staff_admin_register", { ...person, p_user_id: user }));
    return json({ id, password }, 201);
  } catch (error) {
    if (error.code !== "has_login") throw error;
    const found = await rpc("staff_admin_find_login", { p_actor: actor, p_email: email });
    if (found.in_team) throw new ApiError(409, "This person is already in your team.");
    throw error;
  }
});

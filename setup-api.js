import { answer, ApiError, checkRequest, connect, extraAccount, json, limit, readBody } from "./server.js";

// The page behind the one-time link of a new client or salesman. The link is the only key, so nothing is told for a wrong one.
export const handleSetupRequest = (request, env) => answer(async () => {
  checkRequest(request);
  const { pathname } = new URL(request.url);
  const finishing = pathname === "/api/setup/finish";
  if (!finishing && pathname !== "/api/setup/check") throw new ApiError(404, "Not found");
  const { rpc, signedIn, withNewUser } = connect(env, "Could not open the account. Please try again.");
  await limit(env, `${pathname}:${request.headers.get("CF-Connecting-IP") || "unknown"}`);

  const body = await readBody(request);
  const token = body?.token;
  const whole = typeof token === "string" && /^[0-9a-f]{64}$/.test(token);
  const info = whole ? await rpc("setup_admin_info", { p_token: token }) : { state: "unknown" };
  if (!finishing) return json(info, 200);
  if (info.state !== "open") throw new ApiError(410, "This link cannot be used any more.");

  const finish = (user, login) => rpc("setup_admin_finish", { p_token: token, p_user_id: user, p_login: login });
  if (info.has_login) {
    // The database checks that this login has the email of the link.
    const login = await signedIn(request);
    if (info.kind === "software") await finish(null, login);
    else {
      const extra = extraAccount();
      await withNewUser(extra.email, extra.password, user => finish(user, login));
    }
  } else {
    if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 72) throw new ApiError(400, "Use a password with 8 to 72 characters.");
    await withNewUser(info.email, body.password, user => finish(user, null));
  }
  return json({ email: info.email }, 201);
});

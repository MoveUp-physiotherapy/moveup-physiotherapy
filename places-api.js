import { answer, ApiError, checkRequest, connect, json, limit, readBody } from "./server.js";

// Opens another account of the same person. The database decides if the account belongs to this login.
export const handlePlacesRequest = (request, env) => answer(async () => {
  checkRequest(request);
  if (new URL(request.url).pathname !== "/api/places/open") throw new ApiError(404, "Not found");
  const { call, rpc, signedIn } = connect(env, "Could not open this account. Please try again.");
  const actor = await signedIn(request);
  await limit(env, `places:${actor}`);

  const target = (await readBody(request))?.user_id;
  if (typeof target !== "string" || !/^[0-9a-f-]{36}$/i.test(target)) throw new ApiError(400, "Choose an account.");
  const email = await rpc("places_admin_check", { p_actor: actor, p_target: target });
  // This makes a one-time code for the browser. It sends no email.
  const link = await call("/auth/v1/admin/generate_link", { body: { type: "magiclink", email } });
  if (!link.ok || !link.data?.hashed_token) throw new ApiError(502, "Could not open this account. Please try again.");
  return json({ token_hash: link.data.hashed_token }, 200);
});

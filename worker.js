import { handleStaffRequest } from "./staff-api.js";
import { handleSetupRequest } from "./setup-api.js";
import { handlePlacesRequest } from "./places-api.js";
import { deleteExpiredEvidence } from "./evidence-cleanup.js";

export default {
  // Runs every hour, see "triggers" in wrangler.jsonc
  async scheduled(event, env) {
    await deleteExpiredEvidence(env);
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    // Staff logins, used by the owner's Team page
    if (url.pathname === "/api/staff" || url.pathname.startsWith("/api/staff/")) {
      return handleStaffRequest(request, env);
    }

    // One-time links of new clients
    if (url.pathname.startsWith("/api/setup/")) return handleSetupRequest(request, env);
    // One login with more than one account
    if (url.pathname.startsWith("/api/places/")) return handlePlacesRequest(request, env);

    // Everything else is the app
    return env.ASSETS.fetch(request);
  }
};

import { handleStaffRequest } from "./staff-api.js";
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

    // Everything else is the app
    return env.ASSETS.fetch(request);
  }
};

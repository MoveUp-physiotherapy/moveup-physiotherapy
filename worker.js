
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Booking API
    if (url.pathname === "/api/bookings") {

      if (request.method !== "POST") {
        return json({ error: "Method not allowed" }, 405);
      }

      // Apply an edge rate limit before parsing or forwarding personal data.
      // The limit is per client IP and enforced by Cloudflare's Worker Rate Limiting binding.
      if (env.BOOKING_LIMITER) {
        const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
        const { success } = await env.BOOKING_LIMITER.limit({ key: clientIp });
        if (!success) {
          return json({ error: "Too many requests. Please wait a minute and try again." }, 429);
        }
      }

      // Prevent cross-origin booking submissions
      const origin = request.headers.get("Origin");

      if (origin && origin !== url.origin) {
        return json({ error: "Forbidden" }, 403);
      }

      if (!request.headers.get("Content-Type")?.includes("application/json")) {
        return json({ error: "JSON required" }, 415);
      }

      const length = Number(request.headers.get("Content-Length") || 0);

      if (length > 10000) {
        return json({ error: "Request too large" }, 413);
      }

      if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
        return json({ error: "Booking service is not configured" }, 503);
      }

      try {
        const body = await request.json();

        const {
          name,
          phone,
          area,
          service,
          preferredDate,
          notes
        } = body;

        const services = [
          "Musculoskeletal physiotherapy",
          "Post-operative rehabilitation",
          "Neurological rehabilitation",
          "Sports physiotherapy"
        ];

        if (
          typeof name !== "string" ||
          name.trim().length < 2 ||
          name.trim().length > 100
        ) {
          return json({ error: "Please enter a valid name" }, 400);
        }

        if (
          typeof phone !== "string" ||
          !/^[+0-9() -]{7,20}$/.test(phone.trim())
        ) {
          return json({ error: "Please enter a valid phone number" }, 400);
        }

        if (
          typeof area !== "string" ||
          area.trim().length < 2 ||
          area.trim().length > 120
        ) {
          return json({ error: "Please enter your locality" }, 400);
        }

        if (!services.includes(service)) {
          return json({ error: "Invalid service selection" }, 400);
        }

        if (
          preferredDate &&
          (
            typeof preferredDate !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) ||
            !Number.isFinite(Date.parse(preferredDate + "T00:00:00Z")) ||
            new Date(preferredDate + "T00:00:00Z")
              .toISOString().slice(0, 10) !== preferredDate
          )
        ) {
          return json({ error: "Invalid preferred date" }, 400);
        }

        if (
          notes != null &&
          (typeof notes !== "string" || notes.length > 1000)
        ) {
          return json({ error: "Notes are too long" }, 400);
        }

        const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, "");

        const response = await fetch(
          `${supabaseUrl}/rest/v1/booking_requests`,
          {
            method: "POST",
            headers: {
              "apikey": env.SUPABASE_SECRET_KEY,
              "Content-Type": "application/json",
              "Prefer": "return=minimal"
            },
            body: JSON.stringify({
              patient_name: name.trim(),
              phone: phone.trim(),
              area: area.trim(),
              service,
              preferred_date: preferredDate || null,
              notes: notes?.trim() || null,
              status: "pending",
              whatsapp_consent: false
            })
          }
        );

        if (!response.ok) {
          return json({
            error: "Unable to save your request. Please try again."
          }, 502);
        }

        return json({
          success: true,
          message: "Your home visit request has been received."
        }, 201);

      } catch {
        return json({
          error: "Something went wrong. Please try again."
        }, 500);
      }
    }

    // Serve the existing React website
    return env.ASSETS.fetch(request);
  }
};

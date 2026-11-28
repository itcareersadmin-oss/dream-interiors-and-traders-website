
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });

export async function onRequestPost({ request, env }) {
  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
      return json({
        success: false,
        message: "Database service is not configured."
      }, 503);
    }

    const origin = request.headers.get("Origin");
    if (origin && origin !== new URL(request.url).origin) {
      return json({
        success: false,
        message: "Request not allowed."
      }, 403);
    }

    const contentType = request.headers.get("Content-Type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return json({
        success: false,
        message: "JSON data required."
      }, 415);
    }

    const raw = await request.text();

    if (raw.length > 10000) {
      return json({
        success: false,
        message: "Request too large."
      }, 413);
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return json({
        success: false,
        message: "Invalid JSON."
      }, 400);
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return json({
        success: false,
        message: "Invalid form data."
      }, 400);
    }

    // Optional spam-trap field
    if (data.website) {
      return json({ success: true });
    }

    const clean = (value, limit) =>
      typeof value === "string"
        ? value.trim().slice(0, limit)
        : "";

    const name = clean(data.name, 100);
    const mobile = clean(data.mobile || data.phone, 25);
    const email = clean(data.email, 254);
    const location = clean(data.location, 200);
    const service = clean(data.service, 150);
    const message = clean(data.message, 2000);
    const source = clean(data.source, 100);
    const page = clean(data.page, 500);

    const digits = mobile.replace(/\D/g, "");

    if (name.length < 2 || digits.length < 10 || digits.length > 15) {
      return json({
        success: false,
        message: "Enter a valid name and mobile number."
      }, 400);
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({
        success: false,
        message: "Enter a valid email address."
      }, 400);
    }

    const enquiry = {
      name,
      mobile,
      email: email || null,
      location: location || null,
      service: service || null,
      message: message || null,
      source: source || null,
      page: page || null,
      status: "New"
    };

    const url =
      env.SUPABASE_URL.replace(/\/$/, "") +
      "/rest/v1/customer_enquiries";

    const result = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": env.SUPABASE_SECRET_KEY,
        "Prefer": "return=minimal"
      },
      body: JSON.stringify(enquiry)
    });

    if (!result.ok) {
      console.error("Supabase insert failed:", result.status);
      return json({
        success: false,
        message: "Unable to save enquiry. Please try again."
      }, 502);
    }

    return json({
      success: true,
      message: "Enquiry saved successfully."
    });

  } catch (error) {
    console.error("Enquiry API error:", error);

    return json({
      success: false,
      message: "Database connection failed.",
      debug_code: error instanceof TypeError
        ? "TYPE_ERROR"
        : "UNKNOWN_ERROR"
    }, 500);
  }
}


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
    if (
      typeof env.SUPABASE_URL !== "string" ||
      typeof env.SUPABASE_SECRET_KEY !== "string" ||
      typeof env.TURNSTILE_SECRET_KEY !== "string"
    ) {
      console.error("Missing backend configuration");
      return json({ success: false, message: "Enquiry service is not configured." }, 503);
    }

    const supabaseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, "");
    const supabaseKey = env.SUPABASE_SECRET_KEY.replace(/\s+/g, "").trim();
    const turnstileSecret = env.TURNSTILE_SECRET_KEY.trim();

    if (!supabaseUrl || !supabaseKey || !turnstileSecret) {
      console.error("Empty backend configuration");
      return json({ success: false, message: "Enquiry service configuration is incomplete." }, 503);
    }

    try {
      const projectUrl = new URL(supabaseUrl);
      if (
        projectUrl.protocol !== "https:" ||
        projectUrl.username ||
        projectUrl.password ||
        !projectUrl.hostname.endsWith(".supabase.co")
      ) throw new Error("Invalid Supabase URL");
    } catch {
      return json({ success: false, message: "Database URL configuration is invalid." }, 503);
    }

    if (
      !/^[\x21-\x7E]+$/.test(supabaseKey) ||
      !(supabaseKey.startsWith("sb_secret_") || supabaseKey.startsWith("eyJ"))
    ) {
      return json({ success: false, message: "Database API key configuration is invalid." }, 503);
    }

    const requestUrl = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (origin && origin !== requestUrl.origin) {
      return json({ success: false, message: "Request not allowed." }, 403);
    }

    const contentType = request.headers.get("Content-Type") || "";

    if (!contentType.toLowerCase().includes("application/json")) {
      return json({ success: false, message: "JSON data required." }, 415);
    }

    const raw = await request.text();

    if (raw.length > 10000) {
      return json({ success: false, message: "Request too large." }, 413);
    }

    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return json({ success: false, message: "Invalid JSON." }, 400);
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return json({ success: false, message: "Invalid form data." }, 400);
    }

    // Existing honeypot spam check
    if (data.website) {
      return json({ success: true });
    }

    // Clean customer details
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

    // Validate customer details
    const digits = mobile.replace(/\D/g, "");

    if (
      name.length < 2 ||
      digits.length < 10 ||
      digits.length > 15
    ) {
      return json({
        success: false,
        message: "Enter a valid name and mobile number."
      }, 400);
    }

    if (
      email &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return json({
        success: false,
        message: "Enter a valid email address."
      }, 400);
    }

    // Turnstile token validation
    const turnstileToken = clean(
      data.turnstileToken ||
      data["cf-turnstile-response"],
      2048
    );

    if (!turnstileToken) {
      return json({
        success: false,
        message: "Please complete the security verification."
      }, 400);
    }

    // Verify Turnstile token with Cloudflare
    const verifyBody = new FormData();

    verifyBody.append("secret", turnstileSecret);
    verifyBody.append("response", turnstileToken);

    const visitorIp = request.headers.get("CF-Connecting-IP");

    if (visitorIp) {
      verifyBody.append("remoteip", visitorIp);
    }

    let verification;

    try {
      const verifyResponse = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          body: verifyBody,
          signal: AbortSignal.timeout(8000)
        }
      );

      if (!verifyResponse.ok) {
        throw new Error("Turnstile verification unavailable");
      }

      verification = await verifyResponse.json();

    } catch (error) {
      console.error(
        "Turnstile request failed:",
        error.name
      );

      return json({
        success: false,
        message: "Security verification is temporarily unavailable. Please try again."
      }, 503);
    }

    // Reject invalid, expired, reused, or wrong-host tokens
    if (
      verification?.success !== true ||
      typeof verification.hostname !== "string" ||
      verification.hostname.toLowerCase() !==
        requestUrl.hostname.toLowerCase()
    ) {
      console.warn("Turnstile verification rejected");

      return json({
        success: false,
        message: "Security verification failed. Please try again."
      }, 403);
    }

    // Prepare Supabase database record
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

    const apiUrl =
      supabaseUrl + "/rest/v1/customer_enquiries";

    let headers;

    try {
      headers = new Headers();

      headers.set("Content-Type", "application/json");
      headers.set("apikey", supabaseKey);
      headers.set("Prefer", "return=minimal");

    } catch (error) {
      console.error(
        "Invalid API request headers",
        error.name
      );

      return json({
        success: false,
        message: "Database authentication configuration error."
      }, 503);
    }

    // Save customer enquiry to Supabase
    let result;

    try {
      result = await fetch(apiUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(enquiry),
        redirect: "manual"
      });

    } catch (error) {
      console.error(
        "Supabase connection failed:",
        error.name,
        error.message
      );

      return json({
        success: false,
        message: "Unable to connect to database."
      }, 502);
    }

    if (!result.ok) {
      console.error(
        "Supabase insert failed. HTTP status:",
        result.status
      );

      return json({
        success: false,
        message: "Unable to save enquiry. Please try again."
      }, 502);
    }

    // Success
    return json({
      success: true,
      message: "Enquiry saved successfully."
    });

  } catch (error) {
    console.error(
      "Enquiry API unexpected error:",
      error.name,
      error.message
    );

    return json({
      success: false,
      message: "Something went wrong. Please try again."
    }, 500);
  }
}

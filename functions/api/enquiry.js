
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
    // 1. Check environment variables
    if (
      typeof env.SUPABASE_URL !== "string" ||
      typeof env.SUPABASE_SECRET_KEY !== "string"
    ) {
      console.error("Missing Supabase configuration");
      return json({
        success: false,
        message: "Database service is not configured."
      }, 503);
    }

    // 2. Clean configuration values
    const supabaseUrl = env.SUPABASE_URL.trim().replace(/\/+$/, "");

    // Remove accidental whitespace and line breaks
    const supabaseKey = env.SUPABASE_SECRET_KEY
      .replace(/\s+/g, "")
      .trim();

    // Do not log or return the secret key
    if (!supabaseKey || !supabaseUrl) {
      console.error("Empty Supabase configuration");
      return json({
        success: false,
        message: "Database configuration is incomplete."
      }, 503);
    }

    // Validate the database URL
    let projectUrl;

    try {
      projectUrl = new URL(supabaseUrl);

      if (
        projectUrl.protocol !== "https:" ||
        projectUrl.username ||
        projectUrl.password ||
        !projectUrl.hostname.endsWith(".supabase.co")
      ) {
        throw new Error("Invalid Supabase URL");
      }
    } catch {
      console.error("Invalid Supabase project URL");
      return json({
        success: false,
        message: "Database URL configuration is invalid."
      }, 503);
    }

    // Validate secret key before creating HTTP headers
    if (
      !/^[\x21-\x7E]+$/.test(supabaseKey) ||
      !(
        supabaseKey.startsWith("sb_secret_") ||
        supabaseKey.startsWith("eyJ")
      )
    ) {
      console.error("Invalid Supabase key format");
      return json({
        success: false,
        message: "Database API key configuration is invalid."
      }, 503);
    }

    // 3. Check request origin
    const origin = request.headers.get("Origin");

    if (origin && origin !== new URL(request.url).origin) {
      return json({
        success: false,
        message: "Request not allowed."
      }, 403);
    }

    // 4. Verify JSON content type
    const contentType = request.headers.get("Content-Type") || "";

    if (!contentType.toLowerCase().includes("application/json")) {
      return json({
        success: false,
        message: "JSON data required."
      }, 415);
    }

    // 5. Read form data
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

    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      return json({
        success: false,
        message: "Invalid form data."
      }, 400);
    }

    // Optional honeypot spam check
    if (data.website) {
      return json({ success: true });
    }

    // 6. Clean customer details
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

    // 7. Validate required details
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

    // 8. Prepare database record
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

    // 9. Supabase REST API URL
    const apiUrl =
      supabaseUrl + "/rest/v1/customer_enquiries";

    // 10. Prepare valid HTTP headers
    let headers;

    try {
      headers = new Headers();

      headers.set("Content-Type", "application/json");
      headers.set("apikey", supabaseKey);
      headers.set("Prefer", "return=minimal");

    } catch (error) {
      console.error("Invalid API request headers", error.name);

      return json({
        success: false,
        message: "Database authentication configuration error."
      }, 503);
    }

    // 11. Save enquiry to Supabase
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

    // 12. Handle database errors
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

    // 13. Return success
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

const ALLOWED_ORIGINS = new Set([
    "https://gradspire.in",
    "https://www.gradspire.in"
]);

const ENQUIRY_TYPES = new Set([
    "Institutional partnership",
    "General discussion",
    "Platform demonstration",
    "Technical training programs",
    "Placement preparation",
    "Other"
]);

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
        }
    });
}

export default {
    async fetch(request, env) {

        const url = new URL(request.url);

        // Serve the existing website normally
        if (!url.pathname.startsWith("/api/")) {
            return env.ASSETS.fetch(request);
        }

        // Only allow the enquiry endpoint
        if (url.pathname !== "/api/enquiry") {
            return json({
                success: false,
                message: "Endpoint not found."
            }, 404);
        }

        if (request.method !== "POST") {
            return json({
                success: false,
                message: "Method not allowed."
            }, 405);
        }

        // Restrict browser submissions to Gradspire
        const origin = request.headers.get("Origin");

        if (!ALLOWED_ORIGINS.has(origin)) {
            return json({
                success: false,
                message: "Unauthorized origin."
            }, 403);
        }

        // Require JSON requests
        const contentType =
            request.headers.get("Content-Type") || "";

        if (!contentType.includes("application/json")) {
            return json({
                success: false,
                message: "Invalid request format."
            }, 415);
        }

        // Rate limiting
        if (!env.ENQUIRY_LIMITER) {
            return json({
                success: false,
                message: "Service temporarily unavailable."
            }, 503);
        }

        const ip =
            request.headers.get("CF-Connecting-IP") || "unknown";

        const { success: allowed } =
            await env.ENQUIRY_LIMITER.limit({
                key: ip
            });

        if (!allowed) {
            return json({
                success: false,
                message: "Too many requests. Please try again later."
            }, 429);
        }

        try {

            const raw = await request.text();

            if (new TextEncoder().encode(raw).length > 16384) {
                return json({
                    success: false,
                    message: "Request too large."
                }, 413);
            }

            const data = JSON.parse(raw);

            if (!data || typeof data !== "object") {
                return json({
                    success: false,
                    message: "Invalid submission."
                }, 400);
            }

            // Honeypot spam detection
            if (data.botcheck) {
                return json({
                    success: false,
                    message: "Invalid submission."
                }, 400);
            }

            const clean = value =>
                typeof value === "string" ? value.trim() : "";

            const name = clean(data.name);
            const institution = clean(data.institution);
            const designation = clean(data.designation);
            const email = clean(data.email);
            const phone = clean(data.phone);
            const enquiryType = clean(data.enquiry_type);
            const message = clean(data.message);

            // Required field validation
            if (!name || !institution || !designation || !email) {
                return json({
                    success: false,
                    message: "Please complete all required fields."
                }, 400);
            }

            // Validate email address
            const emailPattern =
                /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

            if (!emailPattern.test(email)) {
                return json({
                    success: false,
                    message: "Please enter a valid email address."
                }, 400);
            }

            // Validate enquiry category
            if (!ENQUIRY_TYPES.has(enquiryType)) {
                return json({
                    success: false,
                    message: "Invalid enquiry type."
                }, 400);
            }

            // Restrict field lengths
            if (
                name.length > 100 ||
                institution.length > 200 ||
                designation.length > 100 ||
                email.length > 254 ||
                phone.length > 25 ||
                message.length > 3000
            ) {
                return json({
                    success: false,
                    message: "One or more fields exceed the allowed length."
                }, 400);
            }

            // Check secret configuration
            if (!env.RESEND_API_KEY) {
                return json({
                    success: false,
                    message: "Enquiry service temporarily unavailable."
                }, 503);
            }

            const emailBody = `
NEW GRADSPIRE WEBSITE ENQUIRY

Name: ${name}
Institution: ${institution}
Designation: ${designation}
Email: ${email}
Phone: ${phone || "Not provided"}

Enquiry type: ${enquiryType}

Additional information:
${message || "Not provided"}

Submitted at: ${new Date().toISOString()}

Source: https://gradspire.in
            `.trim();

            // Send email through Resend
            const response = await fetch(
                "https://api.resend.com/emails",
                {
                    method: "POST",
                    headers: {
                        "Authorization": `Bearer ${env.RESEND_API_KEY}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        from: "Gradspire Enquiries <enquiries@notify.gradspire.in>",
                        to: ["partnerships@gradspire.in"],
                        reply_to: email,
                        subject: `Gradspire - ${enquiryType}`,
                        text: emailBody
                    })
                }
            );

            if (!response.ok) {

                console.error(
                    "Resend request failed:",
                    response.status
                );

                return json({
                    success: false,
                    message: "Unable to submit enquiry. Please try again."
                }, 502);
            }

            return json({
                success: true,
                message: "Thank you! Your enquiry has been submitted."
            });

        } catch (error) {

            console.error("Enquiry processing failed.");

            return json({
                success: false,
                message: "Unable to process your enquiry."
            }, 400);
        }
    }
};
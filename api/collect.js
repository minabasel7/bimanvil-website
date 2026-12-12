/**
 * First-party PostHog capture relay (/api/collect) for bimanvil.com.
 * Used automatically when browser shields block posthog.com or when a visitor
 * clicks a download/checkout CTA before array.js finishes bootstrapping.
 * Cookieless: zero cookies set; passes client IP + Vercel geo headers cleanly.
 */

const POSTHOG_TOKEN = 'phc_tPNfr79GVvMtWQ6JAXusXivKrNUpU3qRWRbhb2B6wyyR';
const POSTHOG_CAPTURE_URL = 'https://us.i.posthog.com/capture/';

const ALLOWED_EVENTS = new Set([
    '$pageview',
    'free_trial_download_click',
    'buy_license_click',
    'explore_workspaces_click',
    'workspace_tab_click',
    'faq_toggle',
    'section_view',
    'scroll_depth',
    'social_link_click',
    'contact_action',
    'release_notes_click',
    'nav_link_click',
]);

function detectClientEnv(ua) {
    const s = String(ua || '');
    let os = 'Unknown';
    if (/Windows/i.test(s)) os = 'Windows';
    else if (/Android/i.test(s)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
    else if (/Mac OS X|Macintosh/i.test(s)) os = 'Mac OS X';
    else if (/Linux/i.test(s)) os = 'Linux';

    let deviceType = 'Desktop';
    if (/Mobile|iPhone|Android.*Mobile/i.test(s)) deviceType = 'Mobile';
    else if (/iPad|Tablet/i.test(s)) deviceType = 'Tablet';

    let browser = 'Unknown';
    if (/Edg\//i.test(s)) browser = 'Microsoft Edge';
    else if (/SamsungBrowser/i.test(s)) browser = 'Samsung Internet';
    else if (/OPR\//i.test(s)) browser = 'Opera';
    else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = 'Chrome';
    else if (/Firefox\//i.test(s)) browser = 'Firefox';
    else if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) browser = 'Safari';

    return { os, deviceType, browser };
}

async function readBody(req) {
    if (req.body !== undefined && req.body !== null) {
        if (typeof req.body === 'string') {
            return JSON.parse(req.body);
        }
        return req.body;
    }
    const chunks = [];
    for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
}

module.exports = async function handler(req, res) {
    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    let body;
    try {
        body = await readBody(req);
    } catch (_err) {
        return res.status(400).json({ error: 'Invalid JSON' });
    }

    const event = typeof body.event === 'string' ? body.event.trim() : '';
    if (!ALLOWED_EVENTS.has(event)) {
        return res.status(400).json({ error: 'Unsupported event' });
    }

    const distinctId = typeof body.distinct_id === 'string' && body.distinct_id.trim()
        ? body.distinct_id.trim().slice(0, 128)
        : 'anon-relay';

    const fwd = String(req.headers['x-forwarded-for'] || '');
    const clientIp = (fwd.split(',')[0] || req.headers['x-real-ip'] || '').trim();
    const countryCode = String(req.headers['x-vercel-ip-country'] || '').trim();
    let cityName = String(req.headers['x-vercel-ip-city'] || '').trim();
    if (cityName) {
        try { cityName = decodeURIComponent(cityName); } catch (_e) {}
    }

    const ua = String(req.headers['user-agent'] || '');
    const env = detectClientEnv(ua);
    const inProps = (body.properties && typeof body.properties === 'object' && !Array.isArray(body.properties))
        ? body.properties
        : {};

    const capturePayload = {
        api_key: POSTHOG_TOKEN,
        event,
        distinct_id: distinctId,
        properties: {
            ...inProps,
            ...(clientIp ? { $ip: clientIp } : {}),
            $geoip_disable: false,
            ...(countryCode && !inProps.$geoip_country_code ? { $geoip_country_code: countryCode } : {}),
            ...(cityName && !inProps.$geoip_city_name ? { $geoip_city_name: cityName } : {}),
            ...(!inProps.$os ? { $os: env.os } : {}),
            ...(!inProps.$device_type ? { $device_type: env.deviceType } : {}),
            ...(!inProps.$browser ? { $browser: env.browser } : {}),
            $raw_user_agent: ua,
            telemetry_relay: true,
        },
        timestamp: new Date().toISOString(),
    };

    try {
        await fetch(POSTHOG_CAPTURE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(capturePayload),
        });
    } catch (_err) {
        // Avoid failing user UX if upstream ingestion times out
    }

    return res.status(204).end();
};

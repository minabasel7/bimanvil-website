/**
 * Cookieless first-party-friendly analytics & behavioral telemetry for bimanvil.com.
 * Uses PostHog memory persistence (zero cookies, zero localStorage, zero session replay),
 * with eager click capture and first-party /api/collect relay fallback for fast clicks
 * or tracker-blocked browsers.
 */
(function () {
    'use strict';

    if (window.__bimanvilAnalyticsInit) {
        return;
    }
    window.__bimanvilAnalyticsInit = true;

    var POSTHOG_TOKEN = 'phc_tPNfr79GVvMtWQ6JAXusXivKrNUpU3qRWRbhb2B6wyyR';
    var POSTHOG_HOST = 'https://us.i.posthog.com';
    var POSTHOG_ASSETS = 'https://us-assets.i.posthog.com/static/array.js';

    var host = (window.location && window.location.hostname) || '';
    var isProduction = host === 'bimanvil.com' || host === 'www.bimanvil.com' || host.endsWith('.vercel.app');
    var debugLocal = window.location && window.location.search.indexOf('ph_debug=1') !== -1;

    if (!isProduction && !debugLocal) {
        return;
    }

    function makeId() {
        try {
            if (window.crypto && typeof window.crypto.randomUUID === 'function') {
                return window.crypto.randomUUID();
            }
        } catch (_err) {}
        return 'anon-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    }

    var fallbackDistinctId = makeId();
    var fallbackSessionId = makeId();
    var phSdkReady = false;
    var phSdkFailed = false;
    var fallbackPageviewSent = false;

    function getUtmProps() {
        var out = {};
        try {
            var params = new URLSearchParams(window.location.search);
            ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (key) {
                var val = params.get(key);
                if (val) out[key] = val;
            });
        } catch (_err) {}
        return out;
    }

    var utmProps = getUtmProps();

    function getRefDomain() {
        try {
            if (!document.referrer) return '$direct';
            return new URL(document.referrer).hostname || '$direct';
        } catch (_err) {
            return '$direct';
        }
    }

    function sendViaRelay(eventName, props) {
        if (!isProduction) return;
        try {
            var payload = {
                event: eventName,
                distinct_id: fallbackDistinctId,
                properties: Object.assign(
                    {
                        $session_id: fallbackSessionId,
                        $pathname: (window.location && window.location.pathname) || '/',
                        $current_url: (window.location && window.location.href) || '',
                        $referring_domain: getRefDomain(),
                    },
                    utmProps,
                    props || {}
                ),
            };
            var body = JSON.stringify(payload);
            if (navigator.sendBeacon) {
                var sent = navigator.sendBeacon('/api/collect', new Blob([body], { type: 'application/json' }));
                if (sent) return;
            }
            if (typeof window.fetch === 'function') {
                window.fetch('/api/collect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: body,
                    keepalive: true,
                }).catch(function () {});
            }
        } catch (_err) {}
    }

    var IMMEDIATE_OUTBOUND_EVENTS = {
        free_trial_download_click: true,
        buy_license_click: true,
        release_notes_click: true,
    };

    function track(eventName, props) {
        var baseProps = Object.assign(
            { page_path: (window.location && window.location.pathname) || '/' },
            utmProps,
            props || {}
        );

        // If blocked by privacy shield or fast outbound/download click before SDK loads, deliver immediately via first-party relay
        if (phSdkFailed || (!phSdkReady && IMMEDIATE_OUTBOUND_EVENTS[eventName])) {
            sendViaRelay(eventName, baseProps);
            return;
        }

        try {
            if (window.posthog && typeof window.posthog.capture === 'function') {
                window.posthog.capture(eventName, baseProps, { transport: 'sendBeacon' });
            } else {
                sendViaRelay(eventName, baseProps);
            }
        } catch (_err) {
            sendViaRelay(eventName, baseProps);
        }
    }

    function resolveLocation(el) {
        if (!el || !el.closest) return 'other';
        if (el.closest('nav')) return 'navbar';
        if (el.closest('footer')) return 'footer';
        var section = el.closest('section[id]');
        if (section && section.id) return section.id;
        if (el.closest('.legal-container') || el.closest('.legal-hero')) return 'legal_support';
        return 'other';
    }

    function handleInteraction(evt) {
        if (evt.type === 'auxclick' && evt.button !== 1) return;
        var target = evt.target;
        if (!target || !target.closest) return;

        var wsTab = target.closest('.ws-tab-btn');
        if (wsTab) {
            var span = wsTab.querySelector('span');
            track('workspace_tab_click', {
                tab_id: wsTab.getAttribute('data-target') || '',
                tab_name: span ? span.textContent.trim() : wsTab.textContent.trim(),
                location: 'workspaces',
            });
            return;
        }

        var faqQ = target.closest('.faq-question');
        if (faqQ) {
            var faqItem = faqQ.closest('.faq-item');
            var allFaq = Array.prototype.slice.call(document.querySelectorAll('.faq-item'));
            var faqIdx = faqItem ? allFaq.indexOf(faqItem) + 1 : 0;
            var qSpan = faqQ.querySelector('span');
            var questionText = qSpan ? qSpan.textContent.trim() : faqQ.textContent.trim();
            setTimeout(function () {
                var opened = faqItem ? faqItem.classList.contains('open') : true;
                track('faq_toggle', {
                    question: questionText,
                    opened: opened,
                    index: faqIdx,
                    location: 'faq',
                });
            }, 0);
            return;
        }

        var copyBtn = target.closest('.copy-email-btn, #copyEmailBtn');
        if (copyBtn) {
            var emailVal = copyBtn.getAttribute('data-email')
                || (document.getElementById('supportEmailText') && document.getElementById('supportEmailText').textContent.trim())
                || 'support@bimanvil.com';
            track('contact_action', {
                action: 'copy_email',
                email: emailVal,
                location: resolveLocation(copyBtn),
            });
            return;
        }

        var anchor = target.closest('a[href]');
        if (!anchor) return;
        var href = anchor.getAttribute('href') || '';
        var loc = resolveLocation(anchor);
        var label = (anchor.textContent || '').replace(/\s+/g, ' ').trim();

        if (href.indexOf('BIMAnvil_Setup.exe') !== -1 || href.indexOf('/releases/download/') !== -1) {
            track('free_trial_download_click', {
                location: loc,
                button_text: label,
                release_tag: 'v1.0.0',
                asset: 'BIMAnvil_Setup.exe',
                href: href,
                click_type: evt.type,
            });
            return;
        }

        if (href.indexOf('checkout.freemius.com') !== -1) {
            track('buy_license_click', {
                location: loc,
                button_text: label,
                plan: 'annual_249_usd',
                href: href,
                click_type: evt.type,
            });
            return;
        }

        if (anchor.classList.contains('social-link') && anchor.getAttribute('data-social')) {
            track('social_link_click', {
                platform: anchor.getAttribute('data-social'),
                location: loc,
                href: href,
            });
            return;
        }

        if (href.indexOf('mailto:') === 0) {
            track('contact_action', {
                action: 'mailto_click',
                email: href.replace(/^mailto:/i, ''),
                location: loc,
            });
            return;
        }

        if (href === '#workspaces' && loc === 'home') {
            track('explore_workspaces_click', { location: 'hero', button_text: label });
            return;
        }

        if (href.indexOf('/releases/tag/') !== -1) {
            track('release_notes_click', { location: loc, button_text: label, href: href });
            return;
        }

        if (loc === 'navbar' || loc === 'footer' || loc === 'legal_support') {
            track('nav_link_click', { label: label, href: href, location: loc });
        }
    }

    function bindScrollAndSections() {
        var milestonesHit = {};
        var scrollTimer = null;
        function checkScrollDepth() {
            var doc = document.documentElement;
            var body = document.body;
            var scrollTop = window.pageYOffset || doc.scrollTop || body.scrollTop || 0;
            var maxHeight = Math.max(doc.scrollHeight, body.scrollHeight) - window.innerHeight;
            var pct = maxHeight <= 0 ? 100 : Math.min(100, Math.round((scrollTop / maxHeight) * 100));

            [25, 50, 75, 100].forEach(function (step) {
                if (pct >= step && !milestonesHit[step]) {
                    milestonesHit[step] = true;
                    track('scroll_depth', { percent: step });
                }
            });
        }
        window.addEventListener('scroll', function () {
            if (scrollTimer) return;
            scrollTimer = setTimeout(function () {
                scrollTimer = null;
                checkScrollDepth();
            }, 250);
        }, { passive: true });

        if ('IntersectionObserver' in window) {
            var seenSections = {};
            var secObserver = new IntersectionObserver(function (entries) {
                entries.forEach(function (entry) {
                    if (!entry.isIntersecting) return;
                    var secId = entry.target.id || entry.target.tagName.toLowerCase();
                    if (!seenSections[secId]) {
                        seenSections[secId] = true;
                        track('section_view', { section: secId });
                        secObserver.unobserve(entry.target);
                    }
                });
            }, { threshold: 0.25 });

            document.querySelectorAll('section[id], footer').forEach(function (el) {
                secObserver.observe(el);
            });
        }
    }

    function bootstrapPostHog() {
        var ph = (window.posthog = window.posthog || []);
        if (ph.__SV) return;

        window.posthog._i = [];
        ph.init = function (token, config, name) {
            function setStub(target, method) {
                var parts = method.split('.');
                if (parts.length === 2) {
                    target = target[parts[0]] = target[parts[0]] || [];
                    method = parts[1];
                }
                target[method] = function () {
                    target.push([method].concat(Array.prototype.slice.call(arguments, 0)));
                };
            }

            var target = ph;
            if (name !== undefined) {
                target = ph[name] = [];
            } else {
                name = 'posthog';
            }
            target.people = target.people || [];

            var methods = [
                'capture', 'register', 'register_once', 'unregister',
                'opt_out_capturing', 'has_opted_out_capturing', 'opt_in_capturing',
                'reset', 'isFeatureEnabled', 'onFeatureFlags', 'getFeatureFlag',
                'setPersonPropertiesForFlags'
            ];
            for (var i = 0; i < methods.length; i++) {
                setStub(target, methods[i]);
            }
            window.posthog._i.push([token, config, name]);
        };
        ph.__SV = 1;

        var script = document.createElement('script');
        script.type = 'text/javascript';
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.src = POSTHOG_ASSETS;
        script.onerror = function () {
            phSdkFailed = true;
            if (!fallbackPageviewSent) {
                fallbackPageviewSent = true;
                sendViaRelay('$pageview', { page_path: (window.location && window.location.pathname) || '/' });
            }
        };
        var firstScript = document.getElementsByTagName('script')[0];
        if (firstScript && firstScript.parentNode) {
            firstScript.parentNode.insertBefore(script, firstScript);
        } else {
            document.head.appendChild(script);
        }
    }

    // Bind interaction listeners immediately (before DOMContentLoaded / external scripts)
    document.addEventListener('click', handleInteraction, true);
    document.addEventListener('auxclick', handleInteraction, true);

    bootstrapPostHog();
    window.posthog.init(POSTHOG_TOKEN, {
        api_host: POSTHOG_HOST,
        persistence: 'memory',
        disable_session_recording: true,
        autocapture: false,
        capture_pageview: true,
        capture_pageleave: true,
        person_profiles: 'never',
        transport: 'sendBeacon',
        loaded: function (phInstance) {
            phSdkReady = true;
            if (Object.keys(utmProps).length > 0) {
                phInstance.register(utmProps);
            }
        }
    });
    if (Object.keys(utmProps).length > 0) {
        window.posthog.register(utmProps);
    }

    // Fallback pageview if PostHog CDN is blocked by an adblocker/firewall
    setTimeout(function () {
        if (!phSdkReady && !phSdkFailed && !fallbackPageviewSent) {
            phSdkFailed = true;
            fallbackPageviewSent = true;
            sendViaRelay('$pageview', { page_path: (window.location && window.location.pathname) || '/' });
        }
    }, 3000);

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindScrollAndSections);
    } else {
        bindScrollAndSections();
    }
})();

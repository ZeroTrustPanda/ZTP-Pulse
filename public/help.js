// Help text for every widget and setting, shown when someone clicks a "?" icon.
// what: what the widget shows. data: where the numbers come from. read: how to read it and what to do.
// needs: license, role or product switch it depends on.
'use strict';
window.HUB_HELP = (() => {
  const ZDX = 'ZDX REST API through OneAPI. Needs ZDX Advanced or Advanced Plus (ZDX Standard has no API access) and a read-only ZDX role.';
  const ZINS = 'Zscaler Analytics API (Z-Insights GraphQL) through OneAPI. Needs a ZIA role with analytics access. Data runs 24–48 hours behind.';
  const ZPA = 'ZPA management API through OneAPI. Needs the ZPA customer ID in Settings and a read-only ZPA role.';
  const ZCC = 'Client Connector API through OneAPI. Needs a read-only Client Connector role, and the API turned on for your tenant. Refreshes every 15 minutes.';
  const ZIA = 'ZIA configuration API through OneAPI. Needs a read-only ZIA admin role.';
  const RISK = 'RISK domain of the Zscaler Analytics API (risk_score_history and factor_scores). Needs a Risk360 license, plus the ZINSIGHTS Reader role and a Risk360 role (Read-only Admin is enough) on the API client.';
  const views = 'Use the ⚙ settings on the card to show it as bars, columns, a donut, pie, treemap, 100% stacked bar or table.';
  const trend = 'Use the ⚙ settings on the card to show it as a line, area or columns, and to set warning and critical lines.';

  const types = {
    'score-kpi': { what: 'One number for overall digital experience: the average ZDX score across every monitored app, weighted by how many users each app has.', data: 'ZDX /apps for the dashboard time range.', read: '66–100 is good, 34–65 okay, under 34 poor. A drop here usually traces to one or two apps; add the App scores widget to see which. Can show as a big number or a gauge.', needs: ZDX },
    'alerts-kpi': { what: 'How many ZDX alerts are open right now, broken down by severity.', data: 'ZDX /alerts/ongoing.', read: 'Any critical alert deserves a look. Pair with Ongoing alerts for the detail.', needs: ZDX },
    'devices-kpi': { what: 'How many devices reported to ZDX in the time range.', data: 'ZDX /devices.', read: 'A sudden fall can mean Client Connector or ZDX stopped reporting on a group of devices.', needs: ZDX },
    'apps-table': { what: 'ZDX scores for your apps, with the most impacted region for each.', data: 'ZDX /apps.', read: 'Choose worst, best, selected apps or all in settings, and how many rows. Compact mode fits a small card.', needs: ZDX },
    'app-spotlight': { what: 'A first-look troubleshooting card for one app (or the worst one): score, why it is showing up, page fetch, DNS and availability, worst location and alerts.', data: 'ZDX /apps, /apps/{id}, /apps/{id}/metrics, /apps/{id}/score, locations and alerts.', read: '"Why" lists the metrics furthest from normal. Start with the first line.', needs: ZDX },
    'app-trend': { what: 'One app\'s ZDX score over the time range.', data: 'ZDX /apps/{id}/score.', read: 'Dashed lines mark the okay (66) and poor (34) bands. ' + trend, needs: ZDX },
    'app-metric': { what: 'Page fetch time, DNS time or availability for one app over time.', data: 'ZDX /apps/{id}/metrics.', read: 'Page fetch time is how long the page took to load; DNS is name lookup time. ' + trend, needs: ZDX },
    'score-by-location': { what: 'One app\'s ZDX score at each ZDX location.', data: 'ZDX /apps filtered by location.', read: 'A single poor location points to a site network or ISP problem rather than the app. ' + views, needs: ZDX },
    'score-by-department': { what: 'One app\'s ZDX score for each department.', data: 'ZDX /apps filtered by department.', read: 'One poor department can point to a shared device build or policy. ' + views, needs: ZDX },
    'poor-users': { what: 'Users with a poor score on an app, with their devices.', data: 'ZDX /apps/{id}/users with the poor score bucket.', read: 'Start remote troubleshooting with the lowest scores.', needs: ZDX },
    'device-health': { what: 'CPU, memory and Wi-Fi signal on devices of users with poor scores.', data: 'ZDX /devices/{id}/health-metrics.', read: 'High CPU or memory, or Wi-Fi weaker than -70 dBm, often explains a poor score better than the network does.', needs: ZDX },
    'device-events': { what: 'Recent changes on those devices: crashes, Wi-Fi changes, Client Connector restarts, updates.', data: 'ZDX /devices/{id}/events.', read: 'Look for an event just before the score dropped.', needs: ZDX },
    'alerts': { what: 'Open ZDX alerts with severity, type, devices affected and how long ago they started.', data: 'ZDX /alerts/ongoing.', read: 'Set a minimum device count in settings to hide single-device noise, and sort by devices or most recent.', needs: ZDX },
    'geo-map': { what: 'Where users are connecting from, shaded by ZDX score.', data: 'ZDX /active_geo and /apps by geography.', read: 'Darker poor shading shows regions to look at. Choose country or state level in settings.', needs: ZDX },
    'zscaler-dcs': { what: 'Which Zscaler data centers users reach, and how many users each one serves.', data: 'ZDX cloud path probes on a sample of devices.', read: 'A user far from their data center usually means a DNS or egress problem.', needs: ZDX },
    'path-latency': { what: 'Where latency builds up along the path: device to Wi-Fi, ISP, Zscaler and the app.', data: 'ZDX cloud path probes (/cloudpath-probes/{id}/cloudpath).', read: 'The longest segment is the one to fix. ISP hops point to the carrier; the last hop points to the app.', needs: ZDX },
    'alert-history': { what: 'Alerts raised over the last 7 or 14 days, by day.', data: 'ZDX /alerts/historical.', read: 'Repeating spikes on the same day or hour point to scheduled jobs or shift changes. ' + trend, needs: ZDX },
    'zpa-connectors': { what: 'App Connectors up versus down, which are down and for how long, and connector groups with fewer than 2 healthy connectors.', data: 'ZPA connectors and connector groups.', read: 'A group with one healthy connector has no redundancy: one failure takes its apps offline.', needs: ZPA },
    'zpa-versions': { what: 'App Connector software versions, and connectors waiting on an upgrade.', data: 'ZPA connectors.', read: 'Several versions in one group can cause uneven behaviour. ' + views, needs: ZPA },
    'zpa-service-edges': { what: 'Private Service Edges up or down.', data: 'ZPA service edges.', read: 'A down Private Service Edge sends its users to the public cloud edge, which may break on-premises access.', needs: ZPA },
    'zpa-certs': { what: 'Enrollment and browser-access certificates that expire soon.', data: 'ZPA enrollment and browser-access certificate lists. Certificate content and keys are stripped by Pulse.', read: 'Renew anything under 30 days. Choose the look-ahead window in settings.', needs: ZPA },
    'zpa-footprint': { what: 'How big your private access setup is: app segments, segment groups, server groups and connector groups.', data: 'ZPA configuration lists.', read: 'Useful for executive reviews and for tracking a migration off VPN.', needs: ZPA },
    'zpa-map': { what: 'A street map of users, App Connectors, app locations and Private Service Edges, with filters.', data: 'ZPA connectors, service edges, server groups and app segments, placed by their configured locations.', read: 'Red markers are down. Filter by layer, status or app segment.', needs: ZPA + ' Street map tiles are set in Settings.' },
    'zins-threats': { what: 'Threats blocked, by super category: malware, phishing, spyware and others.', data: 'Analytics API, WEB_TRAFFIC threat super categories.', read: views, needs: ZINS },
    'zins-web-location': { what: 'Web transactions by ZIA location.', data: 'Analytics API, WEB_TRAFFIC by location.', read: 'A location with no traffic may have a broken tunnel. ' + views, needs: ZINS },
    'zins-incidents': { what: 'Cyber security incidents by category, and per day.', data: 'Analytics API, CYBER_SECURITY incidents.', read: views, needs: ZINS },
    'zins-shadow-it': { what: 'Cloud apps found in your traffic, ranked by risk, with users and data uploaded.', data: 'Analytics API, SHADOW_IT apps.', read: 'Risk runs 1 (low) to 5 (high). High risk plus large uploads is the first thing to review.', needs: ZINS },
    'zins-casb': { what: 'Top SaaS apps from the CASB (SaaS security) report.', data: 'Analytics API, SAAS_SECURITY.', read: views, needs: ZINS + ' Needs CASB.' },
    'zins-iot': { what: 'IoT devices seen in your traffic, including medical devices, and how many are unclassified.', data: 'Analytics API, IOT device stats.', read: 'Unclassified devices are worth identifying; medical devices often can\'t run an agent.', needs: ZINS },
    'zins-firewall': { what: 'Zero Trust Firewall sessions by action (allow, block, drop) and by network service.', data: 'Analytics API, ZERO_TRUST_FIREWALL.', read: 'RDP, SMB and SSH show in amber: check they are expected. ' + views, needs: ZINS },
    'zins-web-trend': { what: 'Total web transactions per day.', data: 'Analytics API, WEB_TRAFFIC with no grouping.', read: 'Weekends dip; a weekday dip can mean an outage or a tunnel down. ' + trend, needs: ZINS },
    'zins-protocols': { what: 'Web traffic by protocol: HTTPS, HTTP, SSL, tunnels.', data: 'Analytics API, WEB_TRAFFIC protocols.', read: 'Plain HTTP and tunnels show in amber. ' + views, needs: ZINS },
    'zins-threat-class': { what: 'Blocked threats by class, such as advanced threats, virus and spyware, and sandbox verdicts.', data: 'Analytics API, WEB_TRAFFIC threat class.', read: views, needs: ZINS },
    'zins-incidents-location': { what: 'Cyber security incidents for each location.', data: 'Analytics API, CYBER_SECURITY incidents by location.', read: 'A location well above the others may have an infected device or a policy gap. ' + views, needs: ZINS },
    'zins-incidents-app': { what: 'Cyber security incidents for each app. AI apps are flagged.', data: 'Analytics API, CYBER_SECURITY incidents by app.', read: views, needs: ZINS },
    'zins-firewall-location': { what: 'Zero Trust Firewall sessions for each location.', data: 'Analytics API, ZERO_TRUST_FIREWALL by location.', read: views, needs: ZINS },
    'zins-shadow-summary': { what: 'How many cloud apps are in use, how much data they upload and download, and how many apps fall in each category.', data: 'Analytics API, SHADOW_IT summary.', read: 'Generative AI shows in amber. Try the treemap view. ' + views, needs: ZINS },
    'risk-score': { what: 'Your Risk360 score next to the industry peer average.', data: RISK, read: 'Lower is better: 0–25 low, 26–50 medium, 51–75 high, 76–100 critical. Shows as a gauge or a big number.', needs: RISK },
    'risk-stages': { what: 'Risk360 score for each factor group, such as the stages of a breach (external attack surface, compromise, lateral propagation, data loss).', data: RISK, read: 'The highest group is where controls are thinnest. ' + views, needs: RISK },
    'risk-trend': { what: 'How the Risk360 score has moved over time.', data: RISK, read: 'Lines mark high (50) and critical (75). Steps down usually follow a policy change. ' + trend, needs: RISK },
    'risk-factors': { what: 'Risk360 factor groups ranked by score, with severity, for the latest scored day.', data: RISK, read: 'Work from the top. Individual factor names and remediations are in the Risk360 portal; the public API returns group scores.', needs: RISK },
    'genai-usage': { what: 'Generative AI apps in use: how many, which are unsanctioned, users, data uploaded, and security incidents on them.', data: 'Analytics API: SHADOW_IT apps (AI categories) and CYBER_SECURITY incidents by app.', read: 'Unsanctioned AI apps with large uploads are the main exposure for patient data. Pulse never pulls prompt text; prompts captured by ZIA or AI Guard may contain regulated or personal data (PHI, PII, payment card data, source code), so review them only in the Zscaler admin portal, limited to the people your data-protection policies allow.', needs: ZINS },
    'alert-devices': { what: 'For the open alert touching the most devices: the devices, their users and where they are.', data: 'ZDX /alerts/ongoing and /alerts/{id}/affected_devices.', read: 'Many devices at one location point to the site; scattered devices point to the app or a shared build.', needs: ZDX },
    'web-probe-devices': { what: 'On an app\'s poor-scoring devices: page fetch, DNS and server response time from ZDX web probes, with a trend line.', data: 'ZDX /devices/{id}/apps/{id}/web-probes.', read: 'Slow server response with fast DNS points to the app; slow DNS points to the resolver. Over 2 seconds page fetch shows red.', needs: ZDX },
    'deep-traces': { what: 'Recent deep tracing sessions on devices of users with poor scores, and their status.', data: 'ZDX /devices/{id}/deeptraces (list only).', read: 'Pulse can\'t start a deep trace: it is read-only. Start one in the ZDX portal, and it shows here.', needs: ZDX },
    'score-heatmap': { what: 'A grid of ZDX scores: busiest apps down the side, locations across the top, each cell coloured good, okay or poor.', data: 'ZDX /administration/locations, then /apps for each location.', read: 'A red column is a location problem; a red row is an app problem; a single red cell is that app at that site. Switch to table view in settings.', needs: ZDX },
    'zcc-fleet': { what: 'Enrolled devices by registration state, and registered devices that have stopped checking in.', data: 'Client Connector getDevices.', read: 'Devices silent 7+ days may be lost, off-network, or have Client Connector disabled. ' + views, needs: ZCC },
    'zcc-versions': { what: 'Share of devices on the newest Client Connector version for each OS, and the most common versions.', data: 'Client Connector getDevices.', read: '"Newest" is the highest version seen in your own fleet. Under 50% shows red.', needs: ZCC },
    'zcc-os': { what: 'Registered devices by operating system and OS version.', data: 'Client Connector getDevices.', read: views, needs: ZCC },
    'zcc-stale': { what: 'Registered devices that haven\'t checked in for a set number of days.', data: 'Client Connector getDevices (last seen time).', read: 'Choose 7 to 90 days in settings. Long-silent devices are candidates for cleanup.', needs: ZCC },
    'zcc-tunnels': { what: 'Z-Tunnel 1.0 versus 2.0 across the fleet, and which app profiles devices get.', data: 'Client Connector getDevices.', read: 'Z-Tunnel 1.0 only carries web traffic; 2.0 carries all ports. ' + views, needs: ZCC },
    'zdx-software': { what: 'Most installed software across ZDX devices, or the versions in use for one product you name.', data: 'ZDX /inventory/software.', read: 'Name a product such as Epic or Citrix in settings to see version spread.', needs: ZDX + ' Software inventory is a ZDX Advanced feature.' },
    'zdx-call-quality': { what: 'Teams, Zoom or Webex call quality on a sample of devices: latency, jitter, packet loss and MOS.', data: 'ZDX /devices/{id}/apps/{id}/call-quality-metrics.', read: 'MOS under 3.5, loss over 2%, jitter over 30 ms or latency over 150 ms count as degraded.', needs: ZDX },
    'zia-activation': { what: 'Whether ZIA policy changes are saved but not yet activated.', data: 'ZIA /status.', read: '"Pending" means someone saved changes that are not live yet.', needs: ZIA },
    'zia-locations': { what: 'ZIA locations and sub-locations by country, with SSL inspection, authentication and firewall coverage.', data: 'ZIA /locations. Pre-shared keys are stripped by Pulse.', read: 'Locations without SSL inspection are named at the bottom.', needs: ZIA },
    'zia-tunnels': { what: 'GRE tunnels by primary and secondary Zscaler data center, and static IP count.', data: 'ZIA /greTunnels and /staticIP.', read: 'Configuration only: the ZIA API doesn\'t say whether a tunnel is up.', needs: ZIA },
    'zia-sandbox': { what: 'Cloud Sandbox detonations used today against your allowance.', data: 'ZIA /sandbox/report/quota.', read: 'Over 75% shows amber and over 90% red.', needs: ZIA },
    'zpa-posture': { what: 'Access policy rules (allow, deny, disabled, posture-based), posture profiles and trusted networks.', data: 'ZPA access policy, posture and trusted network lists.', read: 'Few rules using posture can mean unmanaged devices reach private apps.', needs: ZPA },
    'cloud-app-traffic': { what: 'The busiest cloud applications by transactions or bytes, with an "Other" bucket for the rest. Apps Shadow IT marks unsanctioned show amber; AI apps are flagged.', data: 'Analytics API CLOUD_APPLICATION domain, query cloud_application_traffic (data from ZIA), cross-checked against SHADOW_IT apps for sanctioned status.', read: 'The treemap shows share at a glance: big amber boxes are popular unsanctioned apps. Switch to bars, donut or table, and between transactions and bytes, in ⚙ settings.', needs: ZINS },
    'zins-url-categories': { what: 'Web transactions by URL category.', data: 'Analytics API, WEB_TRAFFIC top_url_category.', read: views, needs: ZINS },
    'zins-firewall-rules': { what: 'Zero Trust Firewall rules with the most hits. Block rules show red.', data: 'Analytics API, ZERO_TRUST_FIREWALL firewall_rule_policy_hits.', read: 'A default rule near the top means traffic isn\'t matching your specific rules. ' + views, needs: ZINS },
    'zins-network-apps': { what: 'Applications the firewall sees on the network, including clinical protocols such as DICOM and HL7.', data: 'Analytics API, ZERO_TRUST_FIREWALL network_applications.', read: 'RDP, SMB, SSH and Telnet show amber. ' + views, needs: ZINS },
    'genai-sensitive': { what: 'How many times data protection (DLP) matched sensitive data going to each generative AI app.', data: 'Analytics API GENERATIVE_AI domain, query sensitive_data_by_app.', read: 'Counts only. Any match to an unsanctioned app is worth a policy review. The matched content (which may be regulated or personal data) stays in the Zscaler admin portal and is never pulled into Pulse.', needs: ZINS + ' Needs data protection (DLP) policies on AI apps.' },
    'zgql-device-health': { what: 'The ZDX device health score for every device in one call, how many are poor, which part (CPU, memory, disk, Wi-Fi, battery, software) drags poor devices down, and the worst devices.', data: 'ZDX GraphQL devices query with score_metrics.', read: 'If one part dominates "what drags devices down", fix that first: Wi-Fi points to sites, memory or disk points to the device build.', needs: 'ZDX Advanced Plus (ZDX GraphQL). ZDX Advanced has REST only. Covers the last 1–48 hours, up to 1,000 devices per call.' },
    'zgql-service-state': { what: 'ZIA and ZPA service state on every device (on, tunnel forwarding, connecting, error states), tunnel type and trusted-network mode.', data: 'ZDX GraphQL devices query with the device profile.', read: 'Red states are errors such as captive portal, server down or untrusted certificate. Many devices in one error point to a shared cause.', needs: 'ZDX Advanced Plus (ZDX GraphQL).' },
    'zgql-wifi': { what: 'Wi-Fi signal quality and retransmits on every device, weak Wi-Fi by location, and the worst devices.', data: 'ZDX GraphQL devices query with wifi_metrics.', read: 'Weak Wi-Fi bunched at one location points to access point coverage there.', needs: 'ZDX Advanced Plus (ZDX GraphQL).' },
    'zgql-crashes': { what: 'Blue screens, unexpected shutdowns, reboots after a crash, app hangs and app errors across all devices. The API returns at most the last 2 hours of events, whatever time range the dashboard uses.', data: 'ZDX GraphQL device_events query, filtered to 5 crash event types.', read: 'One app at the top of "apps that hang or crash most" usually means a bad version; check it in Software inventory.', needs: 'ZDX Advanced Plus (ZDX GraphQL).' },
    'noc-status': { what: 'One red, amber or green light per health check across every product you switch on.', data: 'The same APIs as the individual widgets.', read: 'Red pulses. Grey means the product is off or returned no data. Add the widget behind any red tile to dig in.', needs: 'Any product switched on in Settings.' },
    'note': { what: 'Free text for instructions, contacts or context on a wall screen.', data: 'Typed by you.', read: 'Good for "who to call" or change-freeze notices.', needs: 'Nothing.' }
  };

  const ui = {
    products: 'Switch on each product the API client has a read-only role for. A widget for a product that is off says so instead of calling the API. ZDX GraphQL only works with ZDX Advanced Plus.',
    vanity: 'Your ZIdentity vanity domain: the part before .zslogin.net in your ZIdentity sign-in address. For https://acme.zslogin.net, enter acme.',
    clientId: 'The client ID of the API client created in ZIdentity (Integration › API Clients).',
    clientSecret: 'The client secret shown once when you create the API client. Pulse encrypts it (AES-256-GCM) with a key made from the admin password and keeps it only in secrets.enc on this computer. It is never written in plain text and never sent back to the browser.',
    adminPassword: 'Signs admins in and unlocks the encrypted secrets. Pulse never stores the password itself: with PULSE_ADMIN_PASSWORD nothing about it is written; otherwise auth.json holds a one-way scrypt check value. After a restart, live data waits until an admin signs in, unless PULSE_ADMIN_PASSWORD is set. If the password is lost, run Pulse with --reset-secrets and enter the client secret again.',
    zpaCustomerId: 'Your ZPA tenant ID, from the ZPA Admin Portal. Only needed for ZPA widgets.',
    cloud: 'Leave blank for production. Only change this if Zscaler told you to use another cloud, such as beta.',
    poll: 'How long Pulse keeps API answers before asking again, and how often kiosk screens refresh. Shorter means fresher data and more API calls.',
    demo: 'Shows sample data and makes no API calls. Turn it off once the connection test passes.',
    map: 'The map behind the Access map. Built in draws country and US state outlines that ship with Pulse, so it works with no internet access and has no usage limits. For street detail choose a tile provider: OpenStreetMap needs no key and is fine for a few screens (its volunteer-run servers block heavy or unidentified use). For many wall screens, use a CARTO key or your own tile server.',
    tokens: 'Each wall screen gets its own view-only token. A token can read dashboards and data but can\'t change anything. Revoke a token to cut that screen off.',
    playlist: 'The dashboards kiosk screens rotate through, in order, and how long each one stays up.',
    kioskPoll: 'How often kiosk screens fetch new data. Pulse caches answers, so several screens don\'t multiply API calls.',
    theme: 'Dark is the NOC console look; light suits a desk. Saved for this dashboard and used on kiosk screens too.',
    views: 'Show the same data another way. Bars and tables suit many items; donut, pie and treemap show share of a whole; columns and lines show change over time.',
    thresholds: 'Draw warning and critical lines on trend charts. Leave blank to use the widget\'s defaults.'
  };
  // Shown in Settings and at #/privacy. Keep this in step with server.js, vault.js and more-products.js.
  const privacy = {
    title: 'Privacy and data: what Pulse stores',
    intro: 'Pulse reads Zscaler data through read-only APIs and shows it. It keeps as little as it can, on this computer only, and sends nothing to Zscaler or anyone else beyond the API calls themselves.',
    sections: [
      { h: 'Saved on disk (in the data folder)', items: [
        'secrets.enc: the OneAPI client secret and the CARTO map key, encrypted with AES-256-GCM. The key is made from the admin password with scrypt and exists only in memory while Pulse runs.',
        'auth.json: a one-way scrypt check value for the admin password, used to verify sign-in. Not the password. Not written at all when PULSE_ADMIN_PASSWORD is set.',
        'settings.json: vanity domain, client ID, cloud, product switches, ZPA customer ID, poll interval and map choice. No secrets.',
        'dashboards.json: dashboard layouts, widget options and the kiosk playlist. No Zscaler data.',
        'kiosk-tokens.json: screen names, creation dates, the last four characters and a SHA-256 hash of each kiosk token. Not the tokens.',
        'Files are written readable only by the account running Pulse (mode 600 on macOS and Linux).'
      ] },
      { h: 'Kept in memory only (gone on restart)', items: [
        'API answers, so many screens share one set of calls: for the poll interval set in Settings (5 minutes by default; Client Connector at least 15 minutes because of its rate limits). Cleared when settings are saved.',
        'The OneAPI access token, until shortly before it expires (about an hour).',
        'Admin sessions: a SHA-256 hash of each session cookie, for up to 12 hours. Signing out removes it.',
        'Failed sign-in counts per network address, for 15 minutes.',
        'Decrypted secrets and the vault key, while Pulse is unlocked.'
      ] },
      { h: 'In the browser', items: [
        'Admin pages hold dashboard data in page memory until the tab closes. Nothing is put in local storage.',
        'Kiosk screens keep their kiosk token in session storage until the tab closes, and take it out of the address bar.',
        'Map tiles load straight from the provider you chose (OpenStreetMap, CARTO or your own), which sees the screen\'s network address.'
      ] },
      { h: 'Never stored or shown', items: [
        'Prompt text from AI apps. Generative AI widgets show counts and volumes only.',
        'User passwords, one-time passwords, pre-shared keys, private keys and certificate contents: Pulse strips these from API answers before anything else sees them.',
        'Analytics history: Pulse does not keep a database of past data. Trends come from the APIs\' own history windows.',
        'Usage telemetry: Pulse sends nothing about how it is used.'
      ] },
      { h: 'Removing everything', items: [
        'Run Pulse with --reset-secrets to delete secrets.enc and auth.json. Delete the data folder to remove all settings and dashboards.',
        'Revoke the API client in ZIdentity to cut Pulse off from Zscaler at once.'
      ] }
    ]
  };
  return { types, ui, privacy };
})();

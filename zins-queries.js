// Z-Insights (ZIA analytics) GraphQL queries, sent to https://api.zsapi.net/zins/graphql.
//
// Only these named, read-only queries can be run; the browser can't send its own GraphQL.
// The field names below follow Zscaler's official Python SDK (zscaler/zins) and were checked
// against a live tenant on 2026-12-15. If a widget shows a GraphQL error such as
// "Cannot query field X on type Y", fix the field name here and restart Pulse.
//
// $start_time and $end_time are epoch milliseconds (Long). Z-Insights data runs 24 to 48
// hours behind, so Pulse always ends the window 2 days ago.

'use strict';

module.exports = {
  // Web traffic by location (transactions).
  webByLocation: `query ($start_time: Long!, $end_time: Long!) {
    WEB_TRAFFIC {
      location(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`,

  // Threat super categories (malware, phishing, spyware ...).
  threatCategories: `query ($start_time: Long!, $end_time: Long!) {
    WEB_TRAFFIC {
      threat_super_categories(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`,

  // Cyber security incidents by threat category.
  incidentsByCategory: `query ($start_time: Long!, $end_time: Long!) {
    CYBER_SECURITY {
      incidents(start_time: $start_time, end_time: $end_time, categorize_by: [THREAT_CATEGORY_ID]) {
        entries { name total }
      }
    }
  }`,

  // Cyber security incidents per day.
  incidentsDaily: `query ($start_time: Long!, $end_time: Long!) {
    CYBER_SECURITY {
      incidents(start_time: $start_time, end_time: $end_time, categorize_by: [TIME]) {
        entries { name total }
      }
    }
  }`,

  // Shadow IT: discovered apps with risk.
  shadowItApps: `query ($start_time: Long!, $end_time: Long!) {
    SHADOW_IT {
      apps(start_time: $start_time, end_time: $end_time) {
        entries { application application_category risk_index sanctioned_state data_uploaded data_downloaded authenticated_users }
      }
    }
  }`,

  // SaaS security (CASB) app report.
  casbApps: `query ($start_time: Long!, $end_time: Long!) {
    SAAS_SECURITY {
      casb_app(start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // IoT device visibility (no time range).
  iotStats: `query {
    IOT {
      device_stats {
        devices_count user_devices_count iot_devices_count server_devices_count un_classified_devices_count
        entries { classifications category total }
      }
    }
  }`,

  // Zero Trust Firewall traffic by action (allow, block ...). Unverified field names.
  firewallActions: `query ($start_time: Long!, $end_time: Long!) {
    ZERO_TRUST_FIREWALL {
      action(start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // Zero Trust Firewall network services (DNS, SMB, RDP ...).
  firewallServices: `query ($start_time: Long!, $end_time: Long!) {
    ZERO_TRUST_FIREWALL {
      network_service(start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // ---- added Dec 14: more Analytics API domains (field names unverified on a live tenant) ----

  // Web traffic by protocol (HTTP, HTTPS, SSL, tunnel ...).
  webProtocols: `query ($start_time: Long!, $end_time: Long!) {
    WEB_TRAFFIC {
      protocols(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`,

  // Daily web transactions: the ungrouped total with a per-day trend.
  webTrend: `query ($start_time: Long!, $end_time: Long!) {
    WEB_TRAFFIC {
      no_grouping(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS, include_trend: true, trend_interval: DAY) {
        entries { name total trend { trend_start_time trend_interval trend_values } }
      }
    }
  }`,

  // Threat classes (advanced threats, virus/spyware, sandbox ...).
  threatClass: `query ($start_time: Long!, $end_time: Long!) {
    WEB_TRAFFIC {
      threat_class(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`,

  // Cyber security incidents by location. categorize_by is required; LOCATION_ID is its only value.
  incidentsByLocation: `query ($start_time: Long!, $end_time: Long!) {
    CYBER_SECURITY {
      cyber_security_location(categorize_by: LOCATION_ID, start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // Cyber security incidents by application.
  incidentsByApp: `query ($start_time: Long!, $end_time: Long!) {
    CYBER_SECURITY {
      incidents(start_time: $start_time, end_time: $end_time, categorize_by: [APP_ID]) {
        entries { name total }
      }
    }
  }`,

  // Zero Trust Firewall traffic by location (public catalog query name: location_firewall).
  firewallByLocation: `query ($start_time: Long!, $end_time: Long!) {
    ZERO_TRUST_FIREWALL {
      location_firewall(start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // Shadow IT summary: app count, data volume and apps per category. (The summary has no
  // sanctioned / unsanctioned split; that lives on each app in the SHADOW_IT apps query.)
  shadowItSummary: `query ($start_time: Long!, $end_time: Long!) {
    SHADOW_IT {
      shadow_it_summary(start_time: $start_time, end_time: $end_time) {
        total_apps total_bytes total_upload_bytes total_download_bytes
        group_by_app_cat_for_app { entries { name total } }
      }
    }
  }`,

  // Risk360 (RISK domain; moved from RISK_SCORE on 2026-10-22). Daily organization, Zscaler-computed
  // and industry-peer scores. Needs the ZINSIGHTS Reader role plus a Risk360 role (Read-only Admin is enough)
  // on the API client, and a Risk360 license.
  riskHistory: `query ($start_time: Long!, $end_time: Long!) {
    RISK {
      risk_score_history(start_time: $start_time, end_time: $end_time) {
        risk_score { score timestamp }
        zscaler_risk_score { score timestamp }
        peer_risk_score { score timestamp }
      }
    }
  }`,

  // Risk360 factor group scores for one day (scoring_date = epoch ms, midnight UTC).
  riskFactors: `query ($scoring_date: Long!) {
    RISK {
      factor_scores(scoring_date: $scoring_date) {
        factor_groups { grp_name score }
      }
    }
  }`,

  // ---- added Dec 14: query names confirmed in the public Analytics API catalog (10 domains,
  // 118 queries) that Zscaler's Z-Insights MCP server exposes. Argument and field shapes follow
  // the other queries and still need checking on a live tenant. ----

  // CLOUD_APPLICATION domain (data from ZIA): traffic per cloud application.
  cloudAppTraffic: `query ($start_time: Long!, $end_time: Long!) {
    CLOUD_APPLICATION {
      cloud_application_traffic(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`,
  cloudAppBytes: `query ($start_time: Long!, $end_time: Long!) {
    CLOUD_APPLICATION {
      cloud_application_traffic(start_time: $start_time, end_time: $end_time, traffic_unit: BYTES) {
        entries { name total }
      }
    }
  }`,

  // Top URL categories by traffic.
  topUrlCategory: `query ($start_time: Long!, $end_time: Long!) {
    WEB_TRAFFIC {
      top_url_category(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`,

  // Firewall rules with the most hits.
  firewallRuleHits: `query ($start_time: Long!, $end_time: Long!) {
    ZERO_TRUST_FIREWALL {
      firewall_rule_policy_hits(start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // Network applications seen by the firewall.
  networkApps: `query ($start_time: Long!, $end_time: Long!) {
    ZERO_TRUST_FIREWALL {
      network_applications(start_time: $start_time, end_time: $end_time) {
        entries { name total }
      }
    }
  }`,

  // GENERATIVE_AI domain: sensitive data (DLP matches) sent to each GenAI app. Counts only.
  genAiSensitive: `query ($start_time: Long!, $end_time: Long!) {
    GENERATIVE_AI {
      sensitive_data_by_app(start_time: $start_time, end_time: $end_time, traffic_unit: TRANSACTIONS) {
        entries { name total }
      }
    }
  }`
};

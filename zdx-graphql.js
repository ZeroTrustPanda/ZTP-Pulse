// ZDX GraphQL (Analytics API, ZDX domain): device-level health, service state, Wi-Fi and crash
// events across the whole fleet in one call. Needs ZDX Advanced Plus: ZDX Advanced has REST only,
// and ZDX Standard has no API access.
//
// Limits that apply to the devices and device_events queries:
// - time_range is RFC3339, on hour boundaries, no more than 14 days back: 1 to 48 hours for
//   devices, and at most 2 hours for device_events (the API answers "maximum time range is 2 hour(s)")
// - first is at most 1000 per page; at most 4 metric blocks per device query
// - device_events needs an event_id filter of at most 5 events
// - the API requires Accept-Encoding: gzip
// Pulse fills __FROM__ / __TO__ itself from whole hours; callers can't send their own GraphQL.
'use strict';

const CRASH_EVENTS = 'sys_os_bsod sys_application_hang sys_os_unexpected_shutdown sys_os_rebooted_after_crash sys_other_application_error';

module.exports = {
  deviceHealth: `query { ZDX { devices(time_range: { from: "__FROM__", to: "__TO__" }, first: 1000) {
    total_count page_info { has_next_page end_cursor }
    edges { node {
      id { value } name { value }
      user_info { user_name { value } loc_name { value } }
      profile { os_name zcc_version }
      score_metrics { device_health_score cpu_usage_score disk_usage_score memory_usage_score wifi_signal_quality_score battery_score software_issues_score }
    } }
  } } }`,

  serviceState: `query { ZDX { devices(time_range: { from: "__FROM__", to: "__TO__" }, first: 1000) {
    total_count page_info { has_next_page end_cursor }
    edges { node { id { value } name { value } profile { zia_state zpa_state tunnel_type network_type zcc_version } } }
  } } }`,

  wifi: `query { ZDX { devices(time_range: { from: "__FROM__", to: "__TO__" }, first: 1000) {
    total_count page_info { has_next_page end_cursor }
    edges { node {
      id { value } name { value }
      user_info { user_name { value } loc_name { value } }
      wifi_metrics { interface_name { value } signal_quality { avg min } rxmit_pct { avg max } }
    } }
  } } }`,

  crashEvents: `query { ZDX { device_events(time_range: { from: "__FROM__", to: "__TO__" }, first: 1000, filter: { event_id: { in: [${CRASH_EVENTS}] } }) {
    total_count page_info { end_cursor has_next_page }
    edges { node { device_id device_name event_id severity timestamp context } }
  } } }`
};

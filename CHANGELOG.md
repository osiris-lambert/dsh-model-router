# Changelog

## 0.1.1 (v1.1) — 2026-11-30

- Settings → Model router now includes a routing audit table with decision source, destination model, classifier result, and classifier/target error codes.
- Filter audit records to errors and download the current host's latest 200 records as JSONL.
- Keep provider error codes while omitting raw provider payloads and message bodies from the audit.
- Cool down classifier failures for 60 seconds to avoid repeating a failing request for every message.
- Show route IDs with descriptions in the default-route selector.
- Show HTTP status and diagnostic details when the settings page cannot load audit records.

## 0.1.0 — 2026-11-27

Initial release.

- Registers `auto-router` as an LLM provider with one model `Auto`.
- Routes each user message to the configured provider/model by keyword matching, optional classifier model, and default fallback.
- Classifier and routing decisions cached per user message within a session.
- Settings page in DSH Desktop (Settings → Model router) with live provider/model dropdowns and save.
- Configuration page in the DSH Plugins panel (bundle detail view).
- Hot-reload: volatile config fields update immediately when saved through the UI.
- Declarative route schema with per-route keywords, task labels, provider, and model.

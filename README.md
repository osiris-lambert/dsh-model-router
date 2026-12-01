# Model router

Adds one provider, `auto-router` (display name **Auto router**), with a single model **Auto**. Every request the session sends through that model is forwarded to the model you configured for the current task category, so a session can write code with one model, design with another, and chat with a third.

```
message ──► keyword match ──► classifier model ──► default route ──► provider/model
```

## Install

Install `@osiris-lambert/dsh-model-router` from the DSH Desktop Plugins page, or add this repository as a Git source or local directory.

## Configure

Models are unset on first install. Select and save a model for the default route to expose Auto in the model picker. Other unconfigured routes are skipped.

After installation, open **Settings → Model router** in DSH Desktop to configure routes, the default fallback, and the optional classifier. Changes take effect immediately without restart.

For manual configuration, add or override the `model-router` entry in your profile's `cordis.patch.yml`:

```yaml
- id: model-router
  name: '@osiris-lambert/dsh-model-router'
  config:
    defaultRoute: chat
    classifier:
      provider: your-fast-provider      # optional — omit for keyword-only routing
      model: your-fast-model
    routes:
      - id: coding
        label: Writing, debugging, or refactoring code
        provider: your-coding-provider
        model: your-coding-model
        keywords: [code, bug, debug, refactor, test]
      - id: chat
        label: Everyday conversation and quick questions
        provider: your-chat-provider
        model: your-chat-model
```

`provider` and `model` must match the ids already registered in your profile (the same ids the model picker shows). A route cannot point at `auto-router` itself.

## How routing works

1. The latest **real user message** is read; injected notices, reminders, and tool output are ignored.
2. **Keywords** of each route are tested in route order — the first match wins and costs nothing extra.
3. Otherwise the optional **classifier** model is asked for one route id; its first whole-token id match wins.
4. If no classifier is configured, or the classifier fails, the **default route** handles the message.

The routing decision is cached per user message for the session — subsequent tool steps for the same message do not re-classify. Each decision is logged as `model-router: <route> → <provider>/<model>`.

## Configuration fields

| Field | Default | Description |
|---|---|---|
| `defaultRoute` | first route | Route id used when nothing else matches |
| `classifier.provider` | — | Provider for the classifier (omit to disable) |
| `classifier.model` | — | Model for the classifier |
| `classifierMaxChars` | 4000 | Characters of the user message sent to the classifier |
| `contextWindow` | 131072 | Fallback context window when targets cannot be resolved |
| `providerName` | `Auto router` | Display name in the model picker |
| `modelName` | `Auto` | Model display name in the picker |

Each route supports:

| Field | Description |
|---|---|
| `id` | Unique route identifier |
| `label` | Task description shown to the classifier |
| `provider` | Registered LLM provider id |
| `model` | Model id within that provider |
| `keywords` | Comma-separated strings; any match routes here |

## Audit trail

Open **Settings → Model router → Routing audit**. Refresh to see the latest 200 routing requests in this Host process, including session IDs, classification results, target models, and classifier or target error codes. The Errors only filter applies to the table and JSONL download. Audit records omit message bodies and raw provider errors.

## Limits

- The session log and usage table record the proxy route (`auto-router/auto`); the concrete model appears only in the log line.
- The classifier adds one short model call per new user message when no keyword matches. Leave `classifier` out to avoid this cost.
- The advertised context window is the smallest context window among the configured targets, so compaction triggers early rather than overflowing the smallest one.

## Requirements

- DSH Desktop ≥ 0.2.2-alpha.2
- At least one LLM provider already configured in your profile

## License

MIT

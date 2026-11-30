/**
 * Task-routing LLM provider for DeepSeek Harness.
 *
 * Registers one virtual provider route whose single model forwards every
 * request to the model configured for the current task category.
 *
 * @module dsh-model-router
 */

import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// Resolve the same Schemastery version used by the running DSH installation.
const requireFromDsh = createRequire(join(process.env.DSH_INSTALL_DIR ?? join(dirname(process.execPath), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'), 'package.json'))
const z = requireFromDsh('@deepseek-ai/schemastery')

const PROVIDER_ID = 'auto-router'
const CLASSIFIER_PURPOSE = 'model-router-classify'
const CACHE_LIMIT = 64
const CLASSIFIER_COOLDOWN = 60_000
const AUDIT_LIMIT = 200
const AUDIT_PATH = '/api/model-router/audit'

// ---------------------------------------------------------------- pure helpers

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n')
}

export function lastUserText(messages) {
  if (!Array.isArray(messages)) return ''
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m === null || typeof m !== 'object' || m.role !== 'user') continue
    if (m.source !== undefined && m.source.kind !== 'user') continue
    const text = textOfContent(m.content).trim()
    if (text !== '') return text
  }
  return ''
}

export function matchKeywords(text, routes) {
  const hay = text.toLowerCase()
  for (const route of routes) {
    for (const kw of route.keywords) {
      if (hay.includes(kw.toLowerCase())) return route
    }
  }
  return undefined
}

function escapeRE(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

export function parseCategory(reply, routes) {
  if (typeof reply !== 'string' || reply === '') return undefined
  let best
  for (const route of routes) {
    const pat = new RegExp(`(^|[^a-z0-9_-])${escapeRE(route.id)}([^a-z0-9_-]|$)`, 'i')
    const idx = reply.search(pat)
    if (idx < 0) continue
    if (best === undefined || idx < best.index) best = { route, index: idx }
  }
  return best?.route
}

function hash(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

const RouteSchema = z.object({
  id: z.string(),
  label: z.string().default(''),
  provider: z.string(),
  model: z.string(),
  keywords: z.array(z.string()).default([]),
})

const ClassifierSchema = z.object({
  provider: z.string().default(''),
  model: z.string().default(''),
})

/** The volatile node is the live-edit boundary exposed through DSH Settings. */
export const Config = z.object({
  providerName: z.string().default('Auto router').volatile(),
  modelName: z.string().default('Auto').volatile(),
  defaultRoute: z.string().default('').volatile(),
  classifierMaxChars: z.number().default(4000).volatile(),
  contextWindow: z.number().default(131072).volatile(),
  classifier: ClassifierSchema.volatile(),
  routes: z.array(RouteSchema).volatile(),
})

export function normalizeConfig(raw) {
  const cfg = raw ?? {}
  const str = (v, fb) => (typeof v === 'string' && v !== '' ? v : fb)
  const pos = (v, fb) => (Number.isSafeInteger(v) && v > 0 ? v : fb)
  const get = (o, k) => {
    if (o === null || o === undefined) return undefined
    const value = o[k]
    return value !== null && value !== undefined && typeof value.get === 'function' ? value.get() : value
  }

  const rawRoutes = get(cfg, 'routes')
  const list = Array.isArray(rawRoutes) ? rawRoutes : []
  if (list.length === 0) throw new Error('model-router: config.routes must list at least one route')

  const seen = new Set()
  const routes = list.map((entry) => {
    const e = entry !== null && typeof entry === 'object' ? entry : {}
    const id = str(get(e, 'id'), '')
    if (id === '') throw new Error('model-router: every route needs an id')
    if (seen.has(id)) throw new Error(`model-router: duplicate route id "${id}"`)
    seen.add(id)
    const provider = str(get(e, 'provider'), '')
    const model = str(get(e, 'model'), '')
    if ((provider === '') !== (model === '')) throw new Error(`model-router: route "${id}" needs provider and model`)
    if (provider === PROVIDER_ID) throw new Error(`model-router: route "${id}" cannot target providers/${PROVIDER_ID}`)
    const kw = get(e, 'keywords')
    return {
      id,
      label: str(get(e, 'label'), id),
      provider,
      model,
      keywords: Array.isArray(kw) ? kw.filter(k => typeof k === 'string' && k !== '') : [],
    }
  })

  const requested = str(get(cfg, 'defaultRoute'), routes[0].id)
  const defaultRoute = routes.find(r => r.id === requested)
  if (!defaultRoute) throw new Error(`model-router: defaultRoute "${requested}" is not a route id`)

  let classifier
  const cl = get(cfg, 'classifier')
  if (cl !== null && cl !== undefined && typeof cl === 'object') {
    const cp = str(get(cl, 'provider'), '')
    const cm = str(get(cl, 'model'), '')
    if (cp !== '' && cm !== '' && cp !== PROVIDER_ID) classifier = { provider: cp, model: cm }
  }

  return {
    providerName: str(get(cfg, 'providerName'), 'Auto router'),
    modelName: str(get(cfg, 'modelName'), 'Auto'),
    modelId: 'auto',
    classifier,
    classifierMaxChars: pos(get(cfg, 'classifierMaxChars'), 4000),
    contextWindow: pos(get(cfg, 'contextWindow'), 131072),
    routes,
    defaultRoute,
  }
}

// -------------------------------------------------------------------- adapter

class RouterAdapter {
  constructor(ctx, settings) {
    this.ctx = ctx
    this.settings = settings
    this.cache = new Map()
    this.contextTokens = undefined
    this.classifierRetryAt = 0
    this.audit = []
  }

  getSettings() {
    return this.settings
  }

  setSettings(settings) {
    this.settings = settings
    this.cache.clear()
    this.contextTokens = undefined
    this.classifierRetryAt = 0
  }

  providerInfo(provider) {
    return { id: provider, name: this.getSettings().providerName }
  }

  providerRetryPolicy() { return undefined }
  imageRequestPricing() { return undefined }
  imageRequestTarget(_p, _m, image) {
    return { width: image.width, height: image.height, maxBytes: image.bytes }
  }

  async listModels(provider) {
    const s = this.getSettings()
    if (!s.defaultRoute.model) return []
    return [{
      provider,
      id: s.modelId,
      name: s.modelName,
      description: s.routes.filter(r => r.model).map(r => `${r.id} → ${r.provider}/${r.model}`).join(', '),
      inputModalities: ['text', 'image'],
    }]
  }

  async resolveModel(provider, model) {
    const s = this.getSettings()
    return {
      provider,
      id: model,
      name: s.modelName,
      inputModalities: ['text', 'image'],
      context: { contextWindow: await this.contextWindow() },
    }
  }

  async prepareCall(provider, model, signal) {
    return { model: await this.resolveModel(provider, model, signal), stream: o => this.stream(o) }
  }

  async *stream(options) {
    const { route, entry } = await this.pickRoute(options)
    this.ctx.logger.info(`model-router: ${route.id} → ${route.provider}/${route.model}`)
    const fwd = { ...options, provider: route.provider, model: route.model }
    delete fwd.reasoningEffort
    try {
      for await (const chunk of this.ctx.llm.stream(fwd)) {
        if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
          entry.targetError = auditError(chunk.reason.failure)
        }
        yield chunk
      }
    } catch (error) {
      entry.targetError = auditError(error)
      throw error
    }
  }

  async contextWindow() {
    if (this.contextTokens !== undefined) return this.contextTokens
    const s = this.getSettings()
    let smallest
    for (const r of s.routes.filter(r => r.model)) {
      let info
      try { info = await this.ctx.llm.resolveModelInfo(r.provider, r.model) } catch { return s.contextWindow }
      const w = info.context?.contextWindow
      if (w === undefined) return s.contextWindow
      smallest = smallest === undefined ? w : Math.min(smallest, w)
    }
    this.contextTokens = smallest ?? s.contextWindow
    return this.contextTokens
  }

  async pickRoute(options) {
    const s = this.getSettings()
    if (!s.defaultRoute.model) throw new Error('Model router: choose a model for the default route in Settings')
    const routes = s.routes.filter(r => r.model)
    const text = lastUserText(options.messages)
    const entry = { at: new Date().toISOString(), session: String(options.sessionId ?? ''), source: 'default', route: s.defaultRoute.id, model: `${s.defaultRoute.provider}/${s.defaultRoute.model}` }
    let route = s.defaultRoute
    if (text !== '') {
      const key = `${options.sessionId ?? ''}\u0000${hash(text)}`
      const cached = this.cache.get(key)
      const known = cached === undefined ? undefined : routes.find(r => r.id === cached)
      if (known) {
        route = known
        entry.source = 'cache'
      } else {
        const matched = matchKeywords(text, routes)
        if (matched) {
          route = matched
          entry.source = 'keyword'
        } else {
          const verdict = await this.classify(text, s, routes, options.signal)
          if (verdict.route) route = verdict.route
          entry.source = verdict.route ? 'classifier' : 'default'
          if (verdict.result) entry.reply = verdict.result
          if (verdict.result && s.classifier) entry.classifier = s.classifier.provider + '/' + s.classifier.model
          if (verdict.error) entry.error = verdict.error
        }
        if (!entry.error && entry.reply !== 'cooldown' && this.getSettings() === s) this.remember(key, route.id)
      }
      entry.route = route.id
      entry.model = `${route.provider}/${route.model}`
    }
    this.record(entry)
    return { route, entry }
  }

  /** Keep the newest decisions so the audit tool and settings view can inspect them. */
  record(entry) {
    if (this.audit.length >= AUDIT_LIMIT) this.audit.shift()
    this.audit.push(entry)
  }

  remember(key, id) {
    if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value)
    this.cache.set(key, id)
  }

  async classify(text, s, routes, signal) {
    if (!s.classifier) return {}
    // A classifier that just failed would repeat the same failure on every message.
    if (Date.now() < this.classifierRetryAt) return { result: 'cooldown' }
    const { provider, model } = s.classifier
    const prompt = [
      'Classify the user message into exactly one category id.',
      'Categories:',
      ...routes.map(r => `- ${r.id}: ${r.label}`),
      `Answer with one id from that list and nothing else. When unsure, answer ${s.defaultRoute.id}.`,
      '',
      'User message:',
      text.slice(0, s.classifierMaxChars),
    ].join('\n')
    let reply = ''
    try {
      for await (const chunk of this.ctx.llm.stream({
        provider, model,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        temperature: 0, maxTokens: 64, purpose: CLASSIFIER_PURPOSE,
        ...(signal ? { signal } : {}),
      })) {
        if (chunk.type === 'text-delta') reply += chunk.text
        else if (chunk.type === 'finish' && chunk.reason.kind === 'error') {
          return this.classifierFailed(s, auditError(chunk.reason.failure))
        }
      }
    } catch (e) {
      return this.classifierFailed(s, auditError(e))
    }
    if (reply.trim() === '') return this.classifierFailed(s, 'EMPTY_RESPONSE')
    const route = parseCategory(reply, routes)
    return { route, result: route?.id ?? 'unrecognized' }
  }

  classifierFailed(settings, error) {
    if (this.getSettings() === settings) this.classifierRetryAt = Date.now() + CLASSIFIER_COOLDOWN
    this.ctx.logger.warn('model-router: classifier failed, using the default route (' + error + ')')
    return { error, result: 'failed' }
  }
}

// Keep structured error codes and numeric upstream codes without copying raw provider payloads.
function auditError(error) {
  const code = String(error?.code ?? '')
  const message = String(error?.message ?? '')
  const upstream = message.match(/(?:["']?code["']?\s*[:=]?\s*["']?|HTTP\s+)(\d{3,8})\b/gi)
  const numbers = upstream?.map(value => value.match(/\d+$/)[0]) ?? []
  const safeCode = /^(?:[A-Z][A-Z0-9_]{1,39}|\d{3,8})$/.test(code) ? code : 'UNKNOWN'
  return [...new Set([safeCode, ...numbers])].join(' ')
}

function registerAuditRoute(ctx, adapter) {
  try {
    ctx.connection.fetch?.register({
      path: AUDIT_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const params = new URL(request.url).searchParams
        const rows = params.get('errors') === '1'
          ? adapter.audit.filter(row => row.error || row.targetError)
          : adapter.audit
        const headers = { 'Cache-Control': 'no-store' }
        if (params.get('format') === 'jsonl') {
          return new Response(rows.map(row => JSON.stringify(row) + '\n').join(''), {
            headers: {
              ...headers,
              'Content-Type': 'application/x-ndjson; charset=utf-8',
              'Content-Disposition': 'attachment; filename="model-router-audit.jsonl"',
            },
          })
        }
        return Response.json(rows, { headers })
      },
    })
    ctx.logger.info(`model-router: audit route registered at ${AUDIT_PATH}`)
  } catch (error) {
    ctx.logger.warn(`model-router: audit route unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// --------------------------------------------------------------------- plugin

export const inject = ['llm']

export function apply(ctx, config) {
  const adapter = new RouterAdapter(ctx, normalizeConfig(config))
  const registration = ctx.llm.registerAdapter([PROVIDER_ID], adapter)
  ctx.inject(['connection'], scope => registerAuditRoute(scope, adapter))
  ctx.on('loader/volatile-update', () => {
    try {
      const next = normalizeConfig(config)
      if (JSON.stringify(next) === JSON.stringify(adapter.getSettings())) return
      adapter.setSettings(next)
      registration.replace([PROVIDER_ID])
    }
    catch (error) { ctx.logger.warn(`model-router: ${error.message}`) }
  })
}

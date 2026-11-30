/**
 * Self-check for the routing decisions and the adapter contract: which text the
 * router reads, keyword priority, classifier-answer parsing, config validation,
 * and one end-to-end forward through a fake `ctx.llm`.
 * Run: node scripts/self-check.mjs
 */
import assert from 'node:assert/strict'
import { apply, lastUserText, matchKeywords, normalizeConfig, parseCategory } from '../index.js'

const routes = normalizeConfig({
  defaultRoute: 'chat',
  routes: [
    { id: 'coding', label: 'code', provider: 'p', model: 'm1', keywords: ['code', 'debug'] },
    { id: 'design', label: 'design', provider: 'p', model: 'm2', keywords: ['architecture'] },
    { id: 'chat', label: 'chat', provider: 'p', model: 'm3' },
  ],
}).routes

// Only a real user utterance counts: notices and reminders also ride as user role.
assert.equal(lastUserText([
  { role: 'user', content: [{ type: 'text', text: 'fix this bug' }], source: { kind: 'user' } },
  { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
  { role: 'user', content: [{ type: 'text', text: '[model changed]' }], source: { kind: 'model-selection' } },
]), 'fix this bug')
assert.equal(lastUserText([{ role: 'user', content: 'plain string input' }]), 'plain string input')
assert.equal(lastUserText([{ role: 'user', content: [{ type: 'image' }] }]), '')

// Route order is priority order.
assert.equal(matchKeywords('debug my code', routes).id, 'coding')
assert.equal(matchKeywords('CODE review', routes).id, 'coding')
assert.equal(matchKeywords('explain architecture', routes).id, 'design')
assert.equal(matchKeywords('hello there', routes), undefined)

// Classifier answers: whole-token match, earliest wins, chatter tolerated.
assert.equal(parseCategory('coding', routes).id, 'coding')
assert.equal(parseCategory('Category: Design.', routes).id, 'design')
assert.equal(parseCategory('this is chatting about chat', routes).id, 'chat')
assert.equal(parseCategory('no idea', routes), undefined)

// Misconfiguration fails at load instead of routing nowhere.
assert.throws(() => normalizeConfig({ routes: [] }), /at least one route/)
assert.throws(() => normalizeConfig({ routes: [{ id: 'a', provider: 'p', model: 'm' }], defaultRoute: 'b' }), /not a route id/)
assert.throws(() => normalizeConfig({ routes: [{ id: 'a', provider: 'auto-router', model: 'm' }] }), /cannot target/)

// Defaults materialize when the row is sparse.
const sparse = normalizeConfig({ routes: [{ id: 'only', provider: 'p', model: 'm' }] })
assert.equal(sparse.defaultRoute.id, 'only')
assert.equal(sparse.modelId, 'auto')
assert.equal(sparse.classifier, undefined)
assert.equal(sparse.contextWindow, 131072)

// ---- adapter contract over a fake ctx.llm ----

/** Fake host: records forwarded calls, answers the classifier, reports fixed context windows. */
function fakeHost(classifierReply, classifierMode) {
  const calls = []
  const llm = {
    registerAdapter(providers, adapter) {
      calls.push({ providers, adapter })
      return Object.assign(() => {}, { replace(routes) { assert.deepEqual(routes, providers) } })
    },
    resolveModelInfo(provider, model) {
      const window = { 'provider-a': 200000, 'provider-b': 128000 }[provider]
      if (window === undefined) throw new Error(`no adapter registered for provider "${provider}"`)
      return Promise.resolve({ provider, id: model, name: model, context: { contextWindow: window } })
    },
    async *stream(options) {
      calls.push({ forwarded: options })
      if (options.purpose === 'model-router-classify') {
        if (classifierMode === 'throw') throw new Error('HTTP 400: {"code":4001}')
        if (classifierMode === 'error') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'HTTP_400', message: 'code 4001' } } }
          return
        }
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: classifierReply }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      yield { type: 'text-delta', index: 0, text: 'hello from target' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  let route
  const connection = { fetch: { register(value) { route = value } } }
  const ctx = { llm, connection, inject(deps, callback) { if (deps.every(dep => ctx[dep])) callback(ctx) }, on(_event, callback) { this.update = callback }, logger: { info() {}, warn() {} } }
  const audit = query => route.fetch(new Request('http://localhost' + route.path + query))
  return { ctx, calls, audit }
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

const host = fakeHost('design')
apply(host.ctx, {
  defaultRoute: 'chat',
  classifier: { provider: 'provider-b', model: 'flash' },
  routes: [
    { id: 'coding', label: 'code', provider: 'provider-a', model: 'coder', keywords: ['refactor'] },
    { id: 'design', label: 'design', provider: 'provider-b', model: 'thinker' },
    { id: 'chat', label: 'chat', provider: 'provider-b', model: 'talker' },
  ],
})

const { providers, adapter } = host.calls[0]
assert.deepEqual(providers, ['auto-router'])
for (const method of ['providerInfo', 'providerRetryPolicy', 'listModels', 'resolveModel', 'prepareCall', 'stream', 'imageRequestTarget']) {
  assert.equal(typeof adapter[method], 'function', `adapter is missing ${method}()`)
}

const models = await adapter.listModels('auto-router')
assert.equal(models.length, 1)
assert.equal(models[0].id, 'auto')
assert.equal(models[0].provider, 'auto-router')
assert.match(models[0].description, /coding → provider-a\/coder/)

// Smallest target context window wins; the picker must never over-claim capacity.
assert.equal((await adapter.resolveModel('auto-router', 'auto')).context.contextWindow, 128000)

// Forwarded route + chunks come straight from the target call.
const forwarded = await collect(adapter.stream({ provider: 'auto-router', model: 'auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'please refactor this' }] }] }))
assert.equal(host.calls.at(-1).forwarded.provider, 'provider-a')
assert.equal(host.calls.at(-1).forwarded.model, 'coder')
assert.equal(forwarded.at(-1).reason.kind, 'stop')
assert.equal(forwarded.at(0).text, 'hello from target')

// No keyword → classifier decides; the same message is not classified twice.
const chatty = [{ role: 'user', content: [{ type: 'text', text: 'hi there' }] }]
await collect(adapter.stream({ provider: 'auto-router', model: 'auto', sessionId: 's1', messages: chatty }))
const afterClassifier = host.calls.length
assert.equal(host.calls.at(-1).forwarded.provider, 'provider-b')
assert.equal(host.calls.at(-1).forwarded.model, 'thinker')
await collect(adapter.stream({ provider: 'auto-router', model: 'auto', sessionId: 's1', messages: chatty }))
assert.equal(host.calls.length, afterClassifier + 1, 'the second step of one message must not re-classify')

// A dead classifier still routes, to the default route.
const broken = fakeHost('?')
apply(broken.ctx, { defaultRoute: 'chat', classifier: { provider: 'provider-b', model: 'flash' }, routes: [
  { id: 'chat', provider: 'provider-b', model: 'talker' },
] })
await collect(broken.calls[0].adapter.stream({ provider: 'auto-router', model: 'auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))
assert.equal(broken.calls.at(-1).forwarded.model, 'talker')

// A classifier that rejects the call or reports a failure must not fail the turn either.
for (const mode of ['throw', 'error']) {
  const dying = fakeHost('', mode)
  apply(dying.ctx, { defaultRoute: 'chat', classifier: { provider: 'provider-b', model: 'flash' }, routes: [
    { id: 'coding', provider: 'provider-a', model: 'coder', keywords: ['refactor'] },
    { id: 'chat', provider: 'provider-b', model: 'talker' },
  ] })
  const chunks = await collect(dying.calls[0].adapter.stream({ provider: 'auto-router', model: 'auto', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))
  assert.equal(dying.calls.at(-1).forwarded.model, 'talker', `classifier ${mode} must fall back to the default route`)
  assert.equal(chunks.at(-1).reason.kind, 'stop', `classifier ${mode} must not surface its own failure`)
}

// A classifier that just failed is not asked again on the next message.
const cooling = fakeHost('', 'error')
apply(cooling.ctx, { defaultRoute: 'chat', classifier: { provider: 'provider-b', model: 'flash' }, routes: [
  { id: 'chat', provider: 'provider-b', model: 'talker' },
] })
const coolingAdapter = cooling.calls[0].adapter
await collect(coolingAdapter.stream({ messages: [{ role: 'user', content: 'first question' }] }))
const afterFirst = cooling.calls.length
await collect(coolingAdapter.stream({ messages: [{ role: 'user', content: 'second question' }] }))
assert.equal(cooling.calls.length, afterFirst + 1, 'a failed classifier must not be retried immediately')

// Every decision is auditable: how it was reached, and what the classifier said.
assert.equal(adapter.audit.length, 3)
assert.deepEqual(adapter.audit.map(row => [row.source, row.route, row.model]), [
  ['keyword', 'coding', 'provider-a/coder'],
  ['classifier', 'design', 'provider-b/thinker'],
  ['cache', 'design', 'provider-b/thinker'],
])
assert.equal(adapter.audit[1].reply, 'design')
assert.equal(adapter.audit[1].error, undefined)
assert.equal(adapter.audit[1].classifier, 'provider-b/flash')
assert.doesNotMatch(JSON.stringify(await (await host.audit('')).json()), /hi there/)

// A classifier failure is audited with its reason so the tool can filter errors.
const failed = fakeHost('', 'error')
apply(failed.ctx, { defaultRoute: 'chat', classifier: { provider: 'provider-b', model: 'flash' }, routes: [
  { id: 'chat', provider: 'provider-b', model: 'talker' },
] })
const failedAdapter = failed.calls[0].adapter
await collect(failedAdapter.stream({ messages: [{ role: 'user', content: 'hi' }] }))
assert.equal(failedAdapter.audit.at(-1).source, 'default')
assert.match(failedAdapter.audit.at(-1).error, /4001/)

// Errors distinguish classification failure from a failed target call.
const originalStream = failed.ctx.llm.stream
failed.ctx.llm.stream = async function* (options) {
  if (options.model === 'talker') {
    yield { type: 'finish', reason: { kind: 'error', failure: { code: 'HTTP_400', message: 'code 4002, api_key=private' } } }
  } else {
    yield* originalStream(options)
  }
}
const targetChunks = await collect(failedAdapter.stream({ messages: [{ role: 'user', content: 'second question' }] }))
assert.equal(targetChunks.at(-1).reason.kind, 'error')
const errorsOnly = await (await failed.audit('?errors=1')).json()
assert.equal(errorsOnly.length, 2)
assert.match(errorsOnly[0].error, /4001/)
assert.equal(errorsOnly[1].reply, 'cooldown')
assert.equal(errorsOnly[1].route, 'chat')
assert.match(errorsOnly[1].targetError, /4002/)
assert.deepEqual(await (await host.audit('?errors=1')).json(), [])
const exported = await failed.audit('?format=jsonl&errors=1')
assert.match(exported.headers.get('Content-Disposition'), /attachment/)
assert.equal(exported.headers.get('Cache-Control'), 'no-store')
const jsonl = await exported.text()
assert.doesNotMatch(jsonl, /api_key|private|second question/)
assert.deepEqual(jsonl.trim().split('\n').map(JSON.parse), errorsOnly)

const { Config } = await import('../index.js')
assert.equal(normalizeConfig(Config({ routes: [{ id: 'chat', provider: 'provider-b', model: 'talker' }] })).defaultRoute.id, 'chat')
const live = fakeHost('?')
let liveRoutes = [{ id: 'chat', provider: 'provider-b', model: 'before' }]
apply(live.ctx, { routes: { get: () => liveRoutes } })
const liveAdapter = live.calls[0].adapter
await collect(liveAdapter.stream({ messages: chatty }))
assert.equal(live.calls.at(-1).forwarded.model, 'before')
liveRoutes = [{ id: 'chat', provider: 'provider-b', model: 'after' }]
live.ctx.update()
await collect(liveAdapter.stream({ messages: chatty }))
assert.equal(live.calls.at(-1).forwarded.model, 'after')

const fresh = fakeHost('?')
const provision = Config({ routes: [{ id: 'build-test', provider: '', model: '' }, { id: 'chat', provider: '', model: '' }], defaultRoute: 'chat' })
apply(fresh.ctx, provision)
const freshAdapter = fresh.calls[0].adapter
assert.deepEqual(await freshAdapter.listModels('auto-router'), [])
await assert.rejects(collect(freshAdapter.stream({ messages: chatty })), /choose a model/)
assert.equal(fresh.calls.length, 1)
let setupRoutes = [{ id: 'build-test', provider: '', model: '', keywords: ['build'] }, { id: 'chat', provider: '', model: '' }]
const setup = fakeHost('?')
apply(setup.ctx, { defaultRoute: 'chat', routes: { get: () => setupRoutes } })
const setupAdapter = setup.calls[0].adapter
setupRoutes = [setupRoutes[0], { id: 'chat', provider: 'provider-b', model: 'talker' }]
setup.ctx.update()
assert.equal((await setupAdapter.listModels('auto-router'))[0].id, 'auto')
await collect(setupAdapter.stream({ messages: [{ role: 'user', content: 'build' }] }))
assert.equal(setup.calls.at(-1).forwarded.model, 'talker')

console.log('model-router self-check: ok')

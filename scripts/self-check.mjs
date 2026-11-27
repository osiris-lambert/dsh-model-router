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
function fakeHost(classifierReply) {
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
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: classifierReply }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      yield { type: 'text-delta', index: 0, text: 'hello from target' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = { llm, on(_event, callback) { this.update = callback }, logger: { info() {}, warn() {} } }
  return { ctx, calls }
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

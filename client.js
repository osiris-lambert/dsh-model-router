window.__ModuleLoader__.load({ id: '@osiris-lambert/dsh-model-router', factory: (require) => { var module = { exports: {} }; var exports = module.exports;
const React = require('react')
const { useState, useEffect, useCallback, useSyncExternalStore } = React
const NS = 'model-router'
const COPY = {
  // The bundle installs without selecting any upstream providers.
  en: { audit: 'Routing audit', auditHint: 'Latest 200 routing requests in the current host process.', auditRefresh: 'Refresh', auditExport: 'Export JSONL', auditErrors: 'Errors only', auditTime: 'Time', auditSession: 'Session', auditSource: 'Decision', auditRoute: 'Route', auditModel: 'Target model', auditClassifier: 'Classifier model', auditReply: 'Classification result', auditError: 'Classifier error', auditTargetError: 'Target error', auditEmpty: 'No routing decisions yet.', auditFailed: 'Could not load audit records.', chooseDefault: 'Choose a model for the default route and save to enable Auto.', stale: 'Settings changed elsewhere. Reload to discard this draft and edit the latest version.', reload: 'Reload', unavailable: 'The host has not exposed router settings.', title: 'Model router', description: 'Configure task-based model routing.', routes: 'Routing rules', id: 'Route ID', label: 'Task description', provider: 'Provider', model: 'Model', keywords: 'Keywords, comma-separated', defaultRoute: 'Default route ID', classifier: 'Classifier model', classifierProvider: 'Provider', classifierModel: 'Model', hint: 'Leave both classifier fields blank to use keyword matching and the default route only.', add: 'Add route', remove: 'Remove', save: 'Save', saving: 'Saving…', saved: 'Saved', failed: 'Could not save. Check the values and try again.', loading: 'Loading settings…' },
  zh: { audit: '路由审计', auditHint: '显示当前宿主进程最近 200 次路由请求。', auditRefresh: '刷新', auditExport: '导出 JSONL', auditErrors: '仅看错误', auditTime: '时间', auditSession: '会话', auditSource: '判定方式', auditRoute: '路由', auditModel: '目标模型', auditClassifier: '分类器模型', auditReply: '分类结果', auditError: '分类器错误', auditTargetError: '目标模型错误', auditEmpty: '暂无路由记录。', auditFailed: '读取审计记录失败。', chooseDefault: '为默认路由选择模型并保存，即可启用 Auto。', stale: '配置已在别处更新，可放弃草稿并重新读取。', reload: '重新读取', unavailable: '宿主尚未提供模型路由配置。', title: '模型路由', description: '配置任务类型对应的模型路由。', routes: '路由规则', id: '路由 ID', label: '任务描述', provider: 'Provider', model: '模型', keywords: '关键词，逗号分隔', defaultRoute: '默认路由 ID', classifier: '分类器模型', classifierProvider: 'Provider', classifierModel: '模型', hint: '分类器两项都留空时，只使用关键词匹配和默认路由。', add: '新增路由', remove: '删除', save: '保存', saving: '保存中…', saved: '已保存', failed: '保存失败，请检查配置后重试。', loading: '正在读取设置…' },
}
const C = (tag, props, ...children) => React.createElement(tag, props, ...children)
const styles = {
  root: { padding: '16px 20px', color: 'var(--dsw-alias-label-primary, inherit)', display: 'flex', flexDirection: 'column', gap: 18 },
  section: { display: 'flex', flexDirection: 'column', gap: 10 },
  heading: { fontSize: 15, fontWeight: 600, margin: 0 },
  row: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 },
  field: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 },
  label: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #888)' },
  input: { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 7, border: '1px solid var(--dsw-alias-border, #ccc)', background: 'var(--dsw-alias-surface, transparent)', color: 'inherit', font: 'inherit' },
  card: { border: '1px solid var(--dsw-alias-border, #ddd)', borderRadius: 9, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 },
  toolbar: { display: 'flex', alignItems: 'center', gap: 10 },
  button: { border: '1px solid var(--dsw-alias-border, #ccc)', borderRadius: 7, padding: '7px 12px', color: 'inherit', background: 'var(--dsw-alias-surface, transparent)', cursor: 'pointer', font: 'inherit' },
  primary: { border: 0, borderRadius: 7, padding: '8px 16px', color: 'var(--dsw-alias-on-accent, #fff)', background: 'var(--dsw-alias-accent, #2563eb)', cursor: 'pointer', font: 'inherit' },
  hint: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #888)' },
}
function AuditTable({ rows, t }) {
  const cell = { padding: 6, borderBottom: '1px solid var(--dsw-alias-border, #ddd)', maxWidth: 240, overflowWrap: 'anywhere', verticalAlign: 'top' }
  const headings = [t.auditTime, t.auditSession, t.auditSource, t.auditRoute, t.auditModel, t.auditClassifier, t.auditReply, t.auditError, t.auditTargetError]
  return C('div', { style: { overflowX: 'auto' } }, C('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
    C('thead', null, C('tr', null, ...headings.map(x => C('th', { key: x, style: { ...cell, textAlign: 'left' } }, x)))),
    C('tbody', null, ...rows.map((row, i) => C('tr', { key: `${row.at}-${i}` }, ...[row.at, row.session, row.source, row.route, row.model, row.classifier, row.reply, row.error, row.targetError].map((x, j) => C('td', { key: j, style: cell }, x || '—')))))))
}
const auditUrl = '/api/model-router/audit'

function AuditPanel({ t }) {
  const [rows, setRows] = useState([])
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [revision, setRevision] = useState(0)
  const [status, setStatus] = useState('loading')
  const [failure, setFailure] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setStatus('loading')
    setFailure('')
    fetch(auditUrl, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 120)}`)
        const data = await response.json()
        if (!Array.isArray(data)) throw new Error(`unexpected body: ${JSON.stringify(data).slice(0, 120)}`)
        if (!controller.signal.aborted) { setRows(data.reverse()); setStatus('ready') }
      })
      .catch(error => {
        if (controller.signal.aborted) return
        setFailure(`${auditUrl} — ${error instanceof Error ? error.message : String(error)}`)
        setStatus('failed')
      })
    return () => controller.abort()
  }, [revision])
  const visible = errorsOnly ? rows.filter(row => row.error || row.targetError) : rows
  return C('section', { style: styles.section },
    C('h2', { style: styles.heading }, t.audit),
    C('p', { style: styles.hint }, t.auditHint),
    C('div', { style: { ...styles.toolbar, flexWrap: 'wrap' } },
      C('button', { type: 'button', style: styles.button, disabled: status === 'loading', onClick: () => setRevision(value => value + 1) }, t.auditRefresh),
      C('label', { style: styles.hint }, C('input', { type: 'checkbox', checked: errorsOnly, onChange: e => setErrorsOnly(e.target.checked) }), ' ', t.auditErrors),
      status === 'ready' && visible.length > 0 ? C('a', { href: auditUrl + '?format=jsonl' + (errorsOnly ? '&errors=1' : ''), download: 'model-router-audit.jsonl', style: styles.button }, t.auditExport) : null),
    status === 'loading' ? C('p', { role: 'status', style: styles.hint }, t.loading) : null,
    status === 'failed' ? C('p', { role: 'alert' }, t.auditFailed, failure ? C('code', { style: { ...styles.hint, display: 'block', marginTop: 4 } }, failure) : null) : null,
    status === 'ready' ? (visible.length ? C(AuditTable, { rows: visible, t }) : C('p', { style: styles.hint }, t.auditEmpty)) : null,
  )
}

function RouterSettings({ t, form, loadModels }) {
  const snapshot = useSyncExternalStore(useCallback(fn => form.subscribe(fn), [form]), useCallback(() => form.getSnapshot(), [form]))
  const values = snapshot.value
  const [draft, setDraft] = useState(null)
  const [status, setStatus] = useState('')
  const [revision, setRevision] = useState()
  const [groups, setGroups] = useState([])
  useEffect(() => {
    let active = true
    loadModels().then(result => { if (active && result.ok) setGroups(result.value.groups.filter(group => group.id !== 'auto-router')) }).catch(() => {})
    return () => { active = false }
  }, [loadModels])
  useEffect(() => {
    if (!values || draft) return
    setRevision(snapshot.revision)
    setDraft({
      defaultRoute: values.defaultRoute ?? '',
      classifierProvider: values.classifier?.provider ?? '',
      classifierModel: values.classifier?.model ?? '',
      routes: (values.routes ?? []).map(r => ({ id: r.id ?? '', label: r.label ?? '', provider: r.provider ?? '', model: r.model ?? '', keywords: (r.keywords ?? []).join(', ') })),
    })
  }, [values, draft, snapshot.revision])
  const edit = useCallback((key, value) => { setDraft(d => ({ ...d, [key]: value })); setStatus('') }, [])
  const editRoute = useCallback((index, key, value) => setDraft(d => ({ ...d, routes: d.routes.map((r, i) => i === index ? { ...r, [key]: value } : r) })), [])
  const save = useCallback(async () => {
    if (!draft || revision === undefined || revision !== snapshot.revision || !snapshot.writable) return
    setStatus('saving')
    const ops = [
      { op: 'set', path: ['defaultRoute'], value: draft.defaultRoute },
      { op: 'set', path: ['classifier'], value: draft.classifierProvider && draft.classifierModel ? { provider: draft.classifierProvider, model: draft.classifierModel } : { provider: '', model: '' } },
      { op: 'set', path: ['routes'], value: draft.routes.map(r => ({ id: r.id.trim(), label: r.label.trim(), provider: r.provider.trim(), model: r.model.trim(), keywords: r.keywords.split(',').map(k => k.trim()).filter(Boolean) })) },
    ]
    const routes = ops[2].value
    if (!routes.length || new Set(routes.map(r => r.id.toLowerCase())).size !== routes.length || routes.some(r => !r.id || Boolean(r.provider) !== Boolean(r.model) || r.provider === 'auto-router') || (draft.defaultRoute && !routes.some(r => r.id === draft.defaultRoute)) || Boolean(draft.classifierProvider) !== Boolean(draft.classifierModel) || draft.classifierProvider === 'auto-router') { setStatus('failed'); return }
    try {
      const ok = await form.mutate(ops, revision)
      if (ok) setRevision(form.getSnapshot().revision)
      setStatus(ok ? 'saved' : 'failed')
    } catch { setStatus('failed') }
  }, [draft, form, revision, snapshot.revision])
  if (snapshot.status === 'unavailable') return C('p', { role: 'alert' }, t.unavailable)
  if (!draft) return C('p', { style: styles.hint }, t.loading)
  const field = (name, value, onChange, placeholder = '', options = []) => C('label', { style: styles.field }, C('span', { style: styles.label }, name), options.length ? C('select', { style: styles.input, value, onChange: e => onChange(e.target.value) }, C('option', { value: '' }, '—'), ...(!options.some(o => o.id === value) && value ? [C('option', { key: value, value }, value)] : []), ...options.map(o => C('option', { key: o.id, value: o.id }, o.name))) : C('input', { style: styles.input, value, placeholder, onChange: e => onChange(e.target.value) }))
  const stale = revision !== snapshot.revision
  const routes = draft.routes.map((r, i) => C('div', { key: i, style: styles.card },
    C('div', { style: styles.row }, field(t.id, r.id, v => editRoute(i, 'id', v), 'coding'), field(t.label, r.label, v => editRoute(i, 'label', v))),
    C('div', { style: styles.row }, field(t.provider, r.provider, v => { editRoute(i, 'provider', v); editRoute(i, 'model', '') }, '', groups), field(t.model, r.model, v => editRoute(i, 'model', v), '', groups.find(g => g.id === r.provider)?.models)),
    field(t.keywords, r.keywords, v => editRoute(i, 'keywords', v)),
    C('button', { type: 'button', style: { ...styles.button, alignSelf: 'flex-start' }, 'aria-label': `${t.remove} ${r.id || i + 1}`, onClick: () => { setStatus(''); setDraft(d => ({ ...d, routes: d.routes.filter((_, n) => n !== i) })) } }, t.remove),
  ))
  return C('fieldset', { disabled: status === 'saving' || !snapshot.writable, style: { ...styles.root, border: 0, minWidth: 0, margin: 0 }, onChangeCapture: () => setStatus('') },
    C('p', { style: styles.hint }, t.description),
    !(draft.routes.find(r => r.id === draft.defaultRoute) ?? draft.routes[0])?.model && C('p', { role: 'status', style: styles.hint }, t.chooseDefault),
    C('section', { style: styles.section }, C('h2', { style: styles.heading }, t.routes), ...routes,
      C('button', { type: 'button', style: { ...styles.button, alignSelf: 'flex-start' }, onClick: () => { setStatus(''); setDraft(d => ({ ...d, routes: [...d.routes, { id: '', label: '', provider: '', model: '', keywords: '' }] })) } }, t.add)),
    C('section', { style: styles.section }, field(t.defaultRoute, draft.defaultRoute, v => edit('defaultRoute', v), 'chat', draft.routes.filter(r => r.id).map(r => ({ id: r.id, name: r.label ? `${r.id} — ${r.label}` : r.id }))),
      C('h2', { style: styles.heading }, t.classifier),
      C('div', { style: styles.row }, field(t.classifierProvider, draft.classifierProvider, v => { edit('classifierProvider', v); edit('classifierModel', '') }, '', groups), field(t.classifierModel, draft.classifierModel, v => edit('classifierModel', v), '', groups.find(g => g.id === draft.classifierProvider)?.models)),
      C('div', { style: styles.hint }, t.hint)),
    stale ? C('p', { role: 'status' }, t.stale, ' ', C('button', { type: 'button', style: styles.button, onClick: () => { setDraft(null); setStatus('') } }, t.reload)) : null,
    C('div', { style: styles.toolbar }, C('button', { type: 'button', style: styles.primary, disabled: status === 'saving' || !snapshot.writable || revision !== snapshot.revision, onClick: save }, status === 'saving' ? t.saving : t.save),
      status === 'saved' ? C('span', { style: styles.hint, role: 'status' }, t.saved) : null,
      status === 'failed' ? C('span', { style: { ...styles.hint, color: 'var(--dsw-alias-danger, #c33)' }, role: 'alert' }, t.failed) : null),
  )
}
exports.name = 'dsh-model-router-client'
exports.inject = ['slots', 'locale', 'configForms', 'remote', 'remote.session']
exports.apply = function apply(ctx) {
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.locale.register(NS, { en: COPY.en, zh: COPY.zh }), 'model-router settings locale')
  const form = ctx.configForms.get(NS)
  const loadModels = () => ctx.remote.session.modelCatalog()
  const Section = props => {
    const copy = Object.fromEntries(Object.keys(COPY.en).map(key => [key, (props.t ?? t)(key)]))
    return C(React.Fragment, null,
      C(RouterSettings, { t: copy, form, loadModels }),
      C('div', { style: styles.root }, C(AuditPanel, { t: copy })))
  }
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: NS, order: 1000, locale: NS,
    label: () => t('title'),
  }, Section))
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config', key: '@osiris-lambert/dsh-model-router', locale: NS,
  }, Section))
}
return module.exports; } });

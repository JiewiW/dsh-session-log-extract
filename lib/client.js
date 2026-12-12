// dsh-session-log-extract 客户端半边：设置页「会话日志解压」标签页。
// 输入 sessionId + 目标路径，把指定会话解压成明文 JSONL 到指定路径。
//
// 格式：DSH web client 模块必须整体包在 window.__ModuleLoader__.load({id,factory}) 壳里，
// 打包器把 client.js 原样拼进 /plugins/?? combo；顶层 return/module.exports 会
// SyntaxError: Illegal return statement → 整个 client bundle 解析失败。
window.__ModuleLoader__.load({
  id: 'dsh-session-log-extract',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var h = React.createElement

    // 主题色一律取宿主语义 token，禁止硬编码色值（避免深色主题白底白字）。
    var THEME = {
      surface: 'var(--dsw-alias-bg-layer-1)',
      surfaceRaised: 'var(--dsw-alias-bg-layer-2)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      text: 'var(--dsw-alias-label-primary)',
      textSecondary: 'var(--dsw-alias-label-secondary)',
      textTertiary: 'var(--dsw-alias-label-tertiary)',
      accent: 'var(--dsw-alias-state-business-primary)',
      primaryFill: 'var(--dsw-alias-button-primary-fill)',
      onPrimary: 'var(--dsw-alias-label-primary-foreground)',
      success: 'var(--dsw-alias-state-success-primary)',
      danger: 'var(--dsw-alias-state-error-primary)',
      warning: 'var(--dsw-alias-state-warn-primary)',
      mono: 'var(--ds-font-family-code)'
    }

    function tint(color, percent) {
      return 'color-mix(in srgb, ' + color + ' ' + percent + '%, transparent)'
    }
    function noticeStyle(color, extra) {
      return Object.assign({
        color: THEME.text,
        background: tint(color, 12),
        borderLeft: '3px solid ' + color,
        padding: '6px 10px', borderRadius: 4, fontSize: 12, lineHeight: 1.5
      }, extra || {})
    }

    var INFO_API = '/plugins/session-log-extract/info'
    var SESSIONS_API = '/plugins/session-log-extract/sessions'
    var EXTRACT_API = '/plugins/session-log-extract/extract'

    function fetchJson(url, options) {
      return fetch(url, options).then(function (res) {
        return res.json().catch(function () { return null }).then(function (body) {
          return { status: res.status, body: body }
        })
      })
    }

    function fieldStyle() {
      return {
        width: '100%', padding: '6px 8px', boxSizing: 'border-box',
        background: THEME.surfaceRaised, color: THEME.text,
        border: '1px solid ' + THEME.borderStrong, borderRadius: 4,
        fontFamily: THEME.mono, fontSize: 12
      }
    }

    function ExtractPanel() {
      var sidState = React.useState('')
      var sessionId = sidState[0], setSessionId = sidState[1]
      var destState = React.useState('')
      var destination = destState[0], setDestination = destState[1]
      var rootState = React.useState('')
      var sessionRoot = rootState[0], setSessionRoot = rootState[1]
      var sessionsState = React.useState([])
      var sessions = sessionsState[0], setSessions = sessionsState[1]
      var infoState = React.useState(null)
      var info = infoState[0], setInfo = infoState[1]
      var busyState = React.useState(false)
      var busy = busyState[0], setBusy = busyState[1]
      var noticeState = React.useState('')
      var notice = noticeState[0], setNotice = noticeState[1]
      var errorState = React.useState('')
      var error = errorState[0], setError = errorState[1]

      React.useEffect(function () {
        fetchJson(INFO_API).then(function (r) {
          if (r.body && r.body.ok) {
            setInfo(r.body)
            setSessionRoot(r.body.sessionRoot || '')
          }
        }).catch(function () { /* 元信息非关键，忽略 */ })
        fetchJson(SESSIONS_API).then(function (r) {
          if (r.body && r.body.ok) {
            var rows = []
            ;(r.body.projects || []).forEach(function (p) {
              ;(p.sessions || []).forEach(function (s) {
                rows.push({ id: s.id, project: p.project, mtime: s.mtime })
              })
            })
            rows.sort(function (a, b) { return String(b.mtime).localeCompare(String(a.mtime)) })
            setSessions(rows)
          } else {
            setError('会话列表接口不可用（插件未加载？）')
          }
        }).catch(function (e) {
          setError('会话列表请求失败：' + (e && e.message ? e.message : String(e)))
        })
      }, [])

      function pickSession(e) {
        var id = e.target.value
        setSessionId(id)
        if (id && !destination) setDestination('~/.dsh/extracted/' + id + '.jsonl')
      }

      function runExtract() {
        var sid = sessionId.trim()
        var dest = destination.trim()
        setNotice(''); setError('')
        if (!sid) { setError('请填写或选择 sessionId'); return }
        if (!dest) { setError('请填写目标存储路径'); return }
        setBusy(true)
        fetchJson(EXTRACT_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid, destination: dest, sessionRoot: sessionRoot.trim() || undefined })
        }).then(function (r) {
          var body = r.body
          if (!body || body.ok !== true) {
            setError('解压失败：' + ((body && body.error) || 'HTTP ' + r.status))
            return
          }
          setNotice('已解压 ' + sid + ' → ' + body.destination + '（' + body.bytes + ' 字节）' +
            (body.warnings && body.warnings.length ? '\n提示：' + body.warnings.join('；') : ''))
        }).catch(function (e) {
          setError('请求失败：' + (e && e.message ? e.message : String(e)))
        }).then(function () { setBusy(false) })
      }

      return h('div', {
        style: {
          color: THEME.text, fontSize: 13, padding: '12px 16px',
          overflowY: 'auto', height: '100%', boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column', gap: 10
        }
      }, [
        h('div', { style: { fontSize: 15, fontWeight: 600 } }, '会话日志解压'),
        h('div', {
          style: { color: THEME.textSecondary, fontSize: 11, lineHeight: 1.6 }
        }, '把 DSH 会话的压缩事件日志解压为明文 JSONL（每行一个事件）。选择会话或手动输入 id，指定目标路径后执行。'),

        info ? h('div', {
          style: { color: THEME.textTertiary, fontSize: 10, fontFamily: THEME.mono, wordBreak: 'break-all' }
        }, '会话根目录：' + (info.sessionRoot || '-')) : null,

        // sessionId：下拉选择 + 手动输入
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } }, [
          h('div', { style: { color: THEME.text, fontSize: 12 } }, '会话 ID'),
          h('select', {
            value: '', onChange: pickSession,
            style: fieldStyle()
          }, [h('option', { key: '__ph', value: '' }, '— 从最近会话选择 —')].concat(
            sessions.map(function (s) {
              return h('option', { key: s.id, value: s.id }, s.id.slice(0, 16) + ' · ' + s.mtime)
            })
          )),
          h('input', {
            type: 'text', value: sessionId,
            placeholder: '手动输入 sessionId',
            onChange: function (e) { setSessionId(e.target.value) },
            style: fieldStyle()
          })
        ]),

        // 目标路径
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } }, [
          h('div', { style: { color: THEME.text, fontSize: 12 } }, '目标存储路径（明文 .jsonl 文件）'),
          h('input', {
            type: 'text', value: destination,
            placeholder: '例如 ~/.dsh/extracted/<sessionId>.jsonl',
            onChange: function (e) { setDestination(e.target.value) },
            style: fieldStyle()
          })
        ]),

        // 会话根目录覆盖（可选）
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } }, [
          h('div', { style: { color: THEME.textSecondary, fontSize: 11 } }, '会话根目录（可选，留空用默认）'),
          h('input', {
            type: 'text', value: sessionRoot,
            placeholder: info ? info.sessionRoot : '~/.dsh/sessions',
            onChange: function (e) { setSessionRoot(e.target.value) },
            style: fieldStyle()
          })
        ]),

        h('div', null,
          h('button', {
            onClick: runExtract,
            disabled: busy || !sessionId.trim() || !destination.trim(),
            style: {
              padding: '7px 16px', background: THEME.primaryFill, color: THEME.onPrimary,
              border: 'none', borderRadius: 4,
              cursor: busy || !sessionId.trim() || !destination.trim() ? 'default' : 'pointer',
              opacity: busy || !sessionId.trim() || !destination.trim() ? 0.5 : 1
            }
          }, busy ? '解压中…' : '解压到指定路径')
        ),

        error ? h('div', { style: noticeStyle(THEME.danger, { whiteSpace: 'pre-wrap' }) }, error) : null,
        notice ? h('div', { style: noticeStyle(THEME.success, { whiteSpace: 'pre-wrap' }) }, notice) : null
      ])
    }

    function apply(ctx) {
      var slots = ctx.slots
      if (!slots) return
      // 设置页标签页：与 cot-anchor / subtodo-trace 同款 settings.section slot（list 注册点，按 id 注册）。
      ctx.effect(function () {
        return slots.inject('settings.section', function () {
          return slots.register(
            { name: 'settings.section', id: 'session-log-extract', label: '会话日志解压', order: 996 },
            ExtractPanel
          )
        })
      }, 'session-log-extract settings section')
    }

    exports.inject = ['slots']
    exports.apply = apply
    return module.exports
  }
})

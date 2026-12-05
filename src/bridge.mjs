/**
 * Authenticated settings bridge serving the Plugin Detail Page UI under
 * `/api/dsh-lazy-tools/{state,save,refresh}`.
 *
 * Primary transport: registers exact `/api/dsh-lazy-tools/*` Fetch routes on
 * DSH `connection.fetch.register(...)` so Desktop, Browser Web, LiveShare,
 * WebWorker, and Mobile Remote (`FullCarrier` over E2EE relay) all share the
 * host's owner-authenticated `/api` channel.
 *
 * Fallback transport: when running in a standalone host/test harness without
 * `connection.fetch.register`, falls back to `webServer.register(...)` guarded
 * fail-closed by `connection.admit(req)`.
 */
const BRIDGE_PREFIX = '/api/dsh-lazy-tools'
const MAX_BODY_BYTES = 262_144

export function bridgeAuthRejection(request, connection) {
  if (!connection) return 503
  if (typeof connection.admit === 'function') {
    try {
      const admission = connection.admit(request)
      if (admission && typeof admission === 'object' && 'rejection' in admission) {
        return admission.rejection
      }
      if (admission && typeof admission === 'object' && 'peer' in admission) {
        return undefined
      }
      return 503
    } catch {
      return 503
    }
  }
  if (typeof connection.requestRejection === 'function') {
    try {
      return connection.requestRejection(request) ?? undefined
    } catch {
      return 503
    }
  }
  return 503
}

function jsonResponse(status, payload) {
  return Response.json(payload, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

async function readFetchJsonBody(request) {
  const raw = await request.text()
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw Object.assign(new Error('Request body too large'), { statusCode: 413 })
  }
  if (raw.trim() === '') return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw Object.assign(new Error('Malformed JSON body'), { statusCode: 400 })
  }
}

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

function readNodeJsonBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = []
    let total = 0
    req.on('data', chunk => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        rejectPromise(Object.assign(new Error('Request body too large'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (total === 0) {
        resolvePromise({})
        return
      }
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        rejectPromise(Object.assign(new Error('Malformed JSON body'), { statusCode: 400 }))
      }
    })
    req.on('error', rejectPromise)
  })
}

export function mountSettingsBridge(ctx, handlers) {
  let connectionFetchActive = false
  let disposeFallbackWebRoutes = null
  const injectFibers = []

  // 1. Official DSH `connection.fetch.register` path (supports Desktop, Web & Mobile FullCarrier)
  injectFibers.push(ctx.inject(['connection'], cctx => {
    const connection = cctx.get('connection')
    const register = typeof connection?.fetch?.register === 'function'
      ? connection.fetch.register.bind(connection.fetch)
      : undefined
    if (!register) return

    cctx.effect(() => {
      if (disposeFallbackWebRoutes) {
        disposeFallbackWebRoutes()
        disposeFallbackWebRoutes = null
      }
      connectionFetchActive = true

      const disposers = [
        register({
          path: `${BRIDGE_PREFIX}/state`,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async () => {
            try {
              return jsonResponse(200, { ok: true, value: await handlers.getState() })
            } catch (error) {
              return jsonResponse(500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
        register({
          path: `${BRIDGE_PREFIX}/refresh`,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async () => {
            try {
              return jsonResponse(200, { ok: true, value: await handlers.refresh() })
            } catch (error) {
              return jsonResponse(500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
        register({
          path: `${BRIDGE_PREFIX}/save`,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async request => {
            let body
            try {
              body = await readFetchJsonBody(request)
            } catch (error) {
              return jsonResponse(error?.statusCode || 400, { ok: false, error: error.message })
            }
            try {
              return jsonResponse(200, { ok: true, value: await handlers.save(body) })
            } catch (error) {
              return jsonResponse(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
      ]

      let cleaned = false
      return async () => {
        if (cleaned) return
        cleaned = true
        connectionFetchActive = false
        await Promise.allSettled(disposers.map(async dispose => dispose?.()))
      }
    }, 'dsh-lazy-tools: connection fetch routes')
  }))

  // 2. Fallback raw `webServer` path when `connection.fetch.register` is absent
  injectFibers.push(ctx.inject(['webServer'], sctx => {
    let connectionContext = sctx
    sctx.inject(['connection.authentication'], actx => {
      connectionContext = actx
      actx.effect(() => () => {
        if (connectionContext === actx) connectionContext = sctx
      }, 'dsh-lazy-tools: bridge auth context')
    })

    const getConnection = () => {
      try {
        return connectionContext.get('connection')
      } catch {
        return undefined
      }
    }

    const guard = (req, res) => {
      const rejection = bridgeAuthRejection(req, getConnection())
      if (rejection !== undefined) {
        writeJson(res, rejection, {
          ok: false,
          error: rejection === 401 || rejection === 403
            ? 'host authentication required'
            : 'bridge admission unavailable',
        })
        return false
      }
      if (req.method !== 'POST') {
        writeJson(res, 405, { ok: false, error: `method not allowed: ${req.method ?? ''}` })
        return false
      }
      return true
    }

    sctx.effect(() => {
      if (connectionFetchActive) return () => {}
      const existingConn = getConnection()
      if (typeof existingConn?.fetch?.register === 'function') return () => {}

      const webServer = sctx.get('webServer')
      const routes = [
        {
          kind: 'exact',
          path: `${BRIDGE_PREFIX}/state`,
          handler: async (req, res) => {
            if (!guard(req, res)) return
            try {
              writeJson(res, 200, { ok: true, value: await handlers.getState() })
            } catch (error) {
              writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        },
        {
          kind: 'exact',
          path: `${BRIDGE_PREFIX}/refresh`,
          handler: async (req, res) => {
            if (!guard(req, res)) return
            try {
              writeJson(res, 200, { ok: true, value: await handlers.refresh() })
            } catch (error) {
              writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        },
        {
          kind: 'exact',
          path: `${BRIDGE_PREFIX}/save`,
          handler: async (req, res) => {
            if (!guard(req, res)) return
            let body
            try {
              body = await readNodeJsonBody(req)
            } catch (error) {
              writeJson(res, error?.statusCode || 400, { ok: false, error: error.message })
              return
            }
            try {
              writeJson(res, 200, { ok: true, value: await handlers.save(body) })
            } catch (error) {
              writeJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          },
        },
      ]
      const disposers = routes.map(route => webServer.register(route))
      let cleaned = false
      const cleanup = () => {
        if (cleaned) return undefined
        cleaned = true
        return Promise.allSettled(disposers.map(async dispose => dispose?.()))
      }
      disposeFallbackWebRoutes = cleanup
      return () => {
        if (disposeFallbackWebRoutes === cleanup) disposeFallbackWebRoutes = null
        return cleanup()
      }
    }, 'dsh-lazy-tools: fallback webServer bridge')
  }))

  let bridgeDisposed = false
  return async () => {
    if (bridgeDisposed) return
    bridgeDisposed = true
    await Promise.allSettled(injectFibers.splice(0).map(async fiber => fiber?.dispose?.()))
  }
}

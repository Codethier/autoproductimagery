import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import { createEvent } from 'h3'
import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { createSSRApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import {
  MCP_DEFAULT_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  McpGetImageInputSchema,
  buildMcpImageGenerationRequest,
} from '../schemas/mcp.ts'
import {
  createMcpApiToken,
  displayMcpTokenPrefix,
  extractBearerToken,
  hashMcpApiToken,
  useMcpAuth,
} from '../server/utils/mcpTokens.ts'
import {
  MCP_MAX_BASE64_UPLOAD_BYTES,
  MCP_MAX_INLINE_IMAGE_BYTES,
  MCP_TOOL_DEFINITIONS,
  handleMcpJsonRpc,
  sanitizeMcpErrorMessage,
  type McpServerDeps,
} from '../server/utils/mcpServer.ts'
import type { AuthContext } from '../server/utils/accountSession.ts'
import { localeMessages } from './i18n-test-helpers.ts'

const ACTOR: AuthContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  organizationId: '22222222-2222-4222-8222-222222222222',
  username: 'apuka',
  displayName: 'Apuka',
  role: 'member',
  organizationName: 'Princess Fashion',
  isBootstrapOwner: false,
  authVersion: 3,
}

function makeH3Event(options: {
  method?: string
  url?: string
  headers?: Record<string, string>
  remoteAddress?: string
} = {}) {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', { value: options.remoteAddress ?? '198.51.100.10' })
  const req = new IncomingMessage(socket)
  req.method = options.method ?? 'POST'
  req.url = options.url ?? '/api/mcp'
  req.headers = {
    host: 'banana.princessfashion.hu',
    'x-forwarded-proto': 'https',
    ...(options.headers ?? {}),
  }
  const res = new ServerResponse(req)
  return createEvent(req, res)
}

test('MCP token generation, hashing, prefix masking, and Bearer extraction', () => {
  const tokenA = createMcpApiToken()
  const tokenB = createMcpApiToken()
  assert.notEqual(tokenA, tokenB)
  assert.match(tokenA, /^bnt_[A-Za-z0-9_-]{43}$/)

  const hashA = hashMcpApiToken(tokenA)
  assert.ok(hashA && /^[0-9a-f]{64}$/.test(hashA))
  assert.equal(hashA, hashMcpApiToken(tokenA))
  const rawSha = createHash('sha256').update(tokenA, 'ascii').digest('hex')
  assert.notEqual(hashA, rawSha, 'token hash must be domain-separated')
  assert.equal(hashMcpApiToken('bnt_short'), undefined)
  assert.equal(hashMcpApiToken('not_a_token'), undefined)

  const prefix = displayMcpTokenPrefix(tokenA)
  assert.equal(prefix, `${tokenA.slice(0, 10)}…`)
  assert.ok(!prefix.includes(tokenA.slice(12)))

  assert.equal(extractBearerToken(`Bearer ${tokenA}`), tokenA)
  assert.equal(extractBearerToken(`bearer   ${tokenA}  `), tokenA)
  assert.equal(extractBearerToken(`Basic ${tokenA}`), undefined)
  assert.equal(extractBearerToken(`Bearer ${tokenA} extra`), undefined)
  assert.equal(extractBearerToken(''), undefined)
  assert.equal(extractBearerToken(undefined), undefined)
})

test('useMcpAuth enforces Bearer-only auth, Origin/CSRF checks, and per-IP failure throttling', async () => {
  const validToken = createMcpApiToken()
  const repo = {
    async authenticateToken(token: string) {
      return token === validToken ? ACTOR : undefined
    },
  }

  // 1. Valid Bearer token succeeds.
  const okEvent = makeH3Event({
    headers: { authorization: `Bearer ${validToken}` },
    remoteAddress: '198.51.100.20',
  })
  const authenticated = await useMcpAuth(okEvent, repo)
  assert.equal(authenticated.userId, ACTOR.userId)
  assert.equal(okEvent.node.res.getHeader('vary'), 'Authorization')

  // 2. Cookie-only request (no Authorization header) is rejected with 401 + WWW-Authenticate.
  const cookieOnlyEvent = makeH3Event({
    headers: { cookie: 'app_session=fake-browser-cookie' },
    remoteAddress: '198.51.100.21',
  })
  await assert.rejects(
    () => useMcpAuth(cookieOnlyEvent, repo),
    (err: any) => err?.statusCode === 401,
  )
  assert.match(String(cookieOnlyEvent.node.res.getHeader('www-authenticate')), /^Bearer /)

  // 3. Cross-origin browser Origin is rejected with 403 (DNS rebinding / CSRF defense).
  const evilOriginEvent = makeH3Event({
    headers: {
      authorization: `Bearer ${validToken}`,
      origin: 'https://evil.example',
    },
    remoteAddress: '198.51.100.22',
  })
  await assert.rejects(
    () => useMcpAuth(evilOriginEvent, repo),
    (err: any) => err?.statusCode === 403,
  )

  // 4. Cross-site Sec-Fetch-Site is rejected with 403.
  const crossSiteEvent = makeH3Event({
    headers: {
      authorization: `Bearer ${validToken}`,
      'sec-fetch-site': 'cross-site',
    },
    remoteAddress: '198.51.100.23',
  })
  await assert.rejects(
    () => useMcpAuth(crossSiteEvent, repo),
    (err: any) => err?.statusCode === 403,
  )

  // 5. Repeated invalid attempts throttle ONLY the offending IP with 429, not other IPs.
  const attackerIp = '203.0.113.99'
  let throttled = false
  for (let i = 0; i < 30; i += 1) {
    const badEvent = makeH3Event({
      headers: { authorization: `Bearer ${createMcpApiToken()}` },
      remoteAddress: attackerIp,
    })
    try {
      await useMcpAuth(badEvent, repo)
      assert.fail('invalid token should fail')
    } catch (err: any) {
      if (err?.statusCode === 429) {
        throttled = true
        break
      }
      assert.equal(err?.statusCode, 401)
    }
  }
  assert.equal(throttled, true, 'repeated invalid Bearer attempts must hit 429 throttle')

  // A different IP with a valid token is unaffected (no cross-IP DoS).
  const bystanderEvent = makeH3Event({
    headers: { authorization: `Bearer ${validToken}` },
    remoteAddress: '203.0.113.100',
  })
  const bystander = await useMcpAuth(bystanderEvent, repo)
  assert.equal(bystander.username, 'apuka')
})

test('buildMcpImageGenerationRequest strictly enforces model primaryControls and capabilities', () => {
  // OpenAI GPT Image 2.5: 9:16 + 2K + max + transparent -> 1440x2560
  const gpt25 = buildMcpImageGenerationRequest({
    prompt: 'Studio fashion photo of a red silk dress',
    model: 'openai/gpt-image-2.5-sunburst',
    inputImages: ['/images/u/dress.jpg'],
    modelImages: [],
    saveFormat: 'png',
    aspectRatio: '9:16',
    resolution: '2K',
    quality: 'max',
    background: 'transparent',
  })
  assert.equal(gpt25.request.model, 'openai/gpt-image-2.5-sunburst')
  assert.equal((gpt25.request.settings as any).size, '1440x2560')
  assert.equal((gpt25.request.settings as any).quality, 'max')
  assert.equal((gpt25.request.settings as any).background, 'transparent')

  // Gemini 3.1 Flash: 9:16 + 2K
  const gemini = buildMcpImageGenerationRequest({
    prompt: 'Budapest boutique fashion editorial',
    model: 'google/gemini-3.1-flash-image',
    inputImages: ['/images/u/dress.jpg'],
    modelImages: [],
    saveFormat: 'webp',
    aspectRatio: '9:16',
    resolution: '2K',
  })
  assert.equal((gemini.request.settings as any).aspectRatio, '9:16')
  assert.equal((gemini.request.settings as any).imageSize, '2K')

  // Grok 2.0: normalizes 2K to lowercase 2k on supported 9:16 ratio (rejects unsupported 4:5)
  const grok = buildMcpImageGenerationRequest({
    prompt: 'Fashion editorial',
    model: 'spacexai/grok-imagine-image-2.0',
    inputImages: [],
    modelImages: [],
    saveFormat: 'webp',
    aspectRatio: '9:16',
    resolution: '2K',
  })
  assert.equal((grok.request.settings as any).resolution, '2k')
  assert.throws(
    () => buildMcpImageGenerationRequest({
      prompt: 'Fashion editorial',
      model: 'spacexai/grok-imagine-image-2.0',
      inputImages: [],
      modelImages: [],
      saveFormat: 'webp',
      aspectRatio: '4:5',
    }),
    /supports aspect ratios/i,
  )

  // Negative cases: unsupported tier, ratio, quality, transparent background, unknown model
  assert.throws(
    () => buildMcpImageGenerationRequest({
      prompt: 'Test',
      model: 'google/gemini-3.1-flash-image',
      inputImages: [],
      modelImages: [],
      saveFormat: 'webp',
      resolution: '3K',
    }),
    /supports resolution tiers/i,
  )

  assert.throws(
    () => buildMcpImageGenerationRequest({
      prompt: 'Test',
      model: 'openai/gpt-image-1.5',
      inputImages: [],
      modelImages: [],
      saveFormat: 'webp',
      aspectRatio: '9:16',
    }),
    /supports fixed ratios\/sizes/i,
  )

  assert.throws(
    () => buildMcpImageGenerationRequest({
      prompt: 'Test',
      model: 'google/gemini-3.1-flash-image',
      inputImages: [],
      modelImages: [],
      saveFormat: 'webp',
      quality: 'high',
    }),
    /does not support a quality parameter/i,
  )

  assert.throws(
    () => buildMcpImageGenerationRequest({
      prompt: 'Test',
      model: 'google/gemini-3.1-flash-image',
      inputImages: [],
      modelImages: [],
      saveFormat: 'webp',
      background: 'transparent',
    }),
    /does not support a background parameter/i,
  )

  assert.throws(
    () => buildMcpImageGenerationRequest({
      prompt: 'Test',
      model: 'unknown/fake-model',
      inputImages: [],
      modelImages: [],
      saveFormat: 'webp',
    }),
    /Unsupported image model/i,
  )
})

test('MCP JSON-RPC protocol: initialize, notifications, ping, tools/list, and protocol errors', async () => {
  // initialize negotiates requested supported protocol version
  const initRes = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't3', version: '1.0' } },
  })
  assert.equal(initRes.negotiatedProtocolVersion, '2025-03-26')
  assert.ok(initRes.response && 'result' in initRes.response)
  const initResult = initRes.response.result as any
  assert.equal(initResult.protocolVersion, '2025-03-26')
  assert.deepEqual(initResult.serverInfo, MCP_SERVER_INFO)
  assert.match(initResult.instructions, /\/api\/mcp\/upload/)

  // unknown protocol version falls back to default
  const fallbackInit = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0',
    id: 'init-2',
    method: 'initialize',
    params: { protocolVersion: '2099-01-01' },
  })
  assert.equal(fallbackInit.negotiatedProtocolVersion, MCP_DEFAULT_PROTOCOL_VERSION)

  // notification (no id) returns null response -> HTTP 202
  const notif = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  })
  assert.equal(notif.response, null)

  // ping
  const ping = await handleMcpJsonRpc(ACTOR, { jsonrpc: '2.0', id: 2, method: 'ping' })
  assert.deepEqual(ping.response, { jsonrpc: '2.0', id: 2, result: {} })

  // tools/list returns all 13 banana_* tools
  const list = await handleMcpJsonRpc(ACTOR, { jsonrpc: '2.0', id: 3, method: 'tools/list' })
  assert.ok(list.response && 'result' in list.response)
  const tools = (list.response.result as any).tools
  assert.equal(tools.length, 13)
  assert.equal(tools.length, MCP_TOOL_DEFINITIONS.length)
  for (const tool of tools) {
    assert.match(tool.name, /^banana_/)
    assert.equal(tool.inputSchema.type, 'object')
  }

  // invalid JSON-RPC payload
  const invalidArray = await handleMcpJsonRpc(ACTOR, [])
  assert.ok(invalidArray.response && 'error' in invalidArray.response)
  assert.equal(invalidArray.response.error.code, -32600)

  // unknown method
  const unknown = await handleMcpJsonRpc(ACTOR, { jsonrpc: '2.0', id: 4, method: 'resources/list' })
  assert.ok(unknown.response && 'error' in unknown.response)
  assert.equal(unknown.response.error.code, -32601)

  // invalid tools/call params
  const missingTool = await handleMcpJsonRpc(ACTOR, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: {} })
  assert.ok(missingTool.response && 'error' in missingTool.response)
  assert.equal(missingTool.response.error.code, -32602)
})

test('MCP tools execute scoped to actor with exact-price hold, upload caps, inline image cap, and redaction', async () => {
  let billingRefreshed = 0
  let uploadedBufferRef: Buffer | undefined
  let pipelineStartPayload: any
  let bgRemovedEnqueued: any
  let bgKicked = 0
  let pipelinePolls = 0

  const fakePipelineId = randomUUID()
  const fakeRunId = randomUUID()
  const fakeBgJobId = randomUUID()

  const deps: McpServerDeps = {
    refreshPendingAccountBilling: (async () => { billingRefreshed += 1 }) as any,
    reconcilePendingAccountBilling: (async () => ({ checked: 1, updated: 1 })) as any,
    createAccountBilling: (() => ({
      balanceFor: async () => ({
        unlimited: true,
        actualBalanceUsd: null,
        confirmedSpendUsd: '1.250000000000',
        outstandingEstimateUsd: '0.000000000000',
        outstandingCount: 0,
        outstandingUnknownCount: 0,
        totalPaidUsd: '0.000000000000',
        unpaidUsd: '1.250000000000',
        overpaidUsd: '0.000000000000',
      }),
    })) as any,
    useGateway: (async () => ({
      invalidateModelCache: () => {},
      listModels: async () => [
        { id: 'google/gemini-3.1-flash-image', name: 'Gemini 3.1 Flash Image', pricing: { image: '0.067' } },
        { id: 'openai/gpt-image-2.5-sunburst', name: 'GPT Image 2.5 Sunburst', pricing: { image: '0.08' } },
      ],
    })) as any,
    withUploadSlot: async fn => fn(),
    useUserFS: (async () => ({
      listAssets: async (query: any) => ({ files: [], dirs: [], scope: query.scope }),
      saveUpload: async (folderPath: string, file: any) => {
        uploadedBufferRef = file.data
        assert.equal(folderPath, '/dresses')
        assert.equal(file.filename, 'red-dress.png')
        return { id: randomUUID(), name: 'red-dress.png', url: '/images/u/red-dress.png', folder: '/dresses' }
      },
      assetByUrl: async (url: string) => ({ id: '33333333-3333-4333-8333-333333333333', kind: 'file', url }),
      getImageForDelivery: async (url: string, preview?: number, _etag?: string, format?: string) => {
        if (url === '/images/u/huge.png' && !preview) {
          return {
            buffer: Buffer.alloc(MCP_MAX_INLINE_IMAGE_BYTES + 1024, 1),
            mimeType: 'image/png',
            width: 3000,
            height: 4000,
            etag: 'W/"huge"',
            notModified: false as const,
            downloadName: 'huge.png',
          }
        }
        return {
          buffer: Buffer.from('fake-webp-bytes'),
          mimeType: format === 'png' ? 'image/png' : 'image/webp',
          width: 720,
          height: 960,
          etag: 'W/"ok"',
          notModified: false as const,
        }
      },
    })) as any,
    createPipelineRepository: (() => ({
      get: async () => ({
        pipeline: {
          id: fakePipelineId,
          name: 'Princess Feed 4:5',
          description: 'Feed model photo',
          revision: 7,
          createdAt: '2026-11-29T00:00:00.000Z',
          updatedAt: '2026-11-29T00:00:00.000Z',
          definition: {
            version: 1,
            nodes: [
              { id: 'img-in', type: 'image-input', label: 'Garment photo', position: { x: 0, y: 0 }, config: { required: true } },
              { id: 'out', type: 'output', label: 'Output', position: { x: 200, y: 0 }, config: {} },
            ],
            edges: [],
          },
        },
      }),
      list: async () => ({ pipelines: [], nextCursor: null }),
      start: async (_id: string, payload: any) => {
        pipelineStartPayload = payload
        return { run: { id: fakeRunId, status: 'queued' } }
      },
    })) as any,
    createPipelineExecutor: (() => ({
      get: async () => {
        pipelinePolls += 1
        return {
          run: {
            id: fakeRunId,
            status: pipelinePolls >= 2 ? 'succeeded' : 'running',
            items: [],
          },
        }
      },
    })) as any,
    runAccountImageGeneration: (async (_actor, request) => ({
      ok: true,
      batchId: 'batch-1',
      obj: [{
        id: 42,
        status: 'succeeded',
        billingState: 'awaiting',
        outputImage: null,
        outputHeld: true,
        model: request.model,
      }],
      summary: { requested: 1, total: 1, succeeded: 1, failed: 0 },
    })) as any,
    useDB: (async () => ({
      getSystemPrompt: async (id: number) => ({
        id,
        status: 'succeeded',
        billingState: 'confirmed',
        priceUsd: '0.067',
        priceSource: 'gateway',
        gatewayGenerationId: 'gw-42',
        outputImage: '/images/u/out-42.webp',
        prompt: 'dress',
      }),
    })) as any,
    createBackgroundRemovalRepository: (() => ({
      enqueue: async (_actor: AuthContext, input: any) => {
        bgRemovedEnqueued = input
        return {
          id: fakeBgJobId,
          status: 'queued',
          model: input.model,
          providerPriceUsd: '0',
          priceSource: 'local-processing',
        }
      },
      get: async () => ({
        id: fakeBgJobId,
        status: 'succeeded',
        outputUrl: '/images/u/cutout.png',
        providerPriceUsd: '0',
        priceSource: 'local-processing',
      }),
    })) as any,
    kickBackgroundRemovalQueue: (async () => { bgKicked += 1 }) as any,
    sleep: async () => {},
  }

  // banana_whoami
  const whoami = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'banana_whoami', arguments: {} },
  }, deps)
  assert.equal(billingRefreshed, 1)
  assert.equal((whoami.response as any).result.structuredContent.user.username, 'apuka')

  // banana_list_models (transparentOnly filter)
  const transparentModels = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 11, method: 'tools/call', params: {
      name: 'banana_list_models',
      arguments: { transparentOnly: true },
    },
  }, deps)
  const listed = (transparentModels.response as any).result.structuredContent.models
  assert.ok(listed.length > 0)
  assert.ok(listed.every((m: any) => m.supportsTransparentBackground === true))

  // banana_upload_image: valid base64 uploads and zeroes buffer afterwards
  const sampleBase64 = Buffer.from('1234567890abcdef-image-bytes').toString('base64')
  const uploaded = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 12, method: 'tools/call', params: {
      name: 'banana_upload_image',
      arguments: {
        imageBase64: `data:image/png;base64,${sampleBase64}`,
        filename: '../../nested/red-dress.png',
        folderPath: '/dresses',
      },
    },
  }, deps)
  assert.equal((uploaded.response as any).result.isError, undefined)
  assert.equal((uploaded.response as any).result.structuredContent.asset.url, '/images/u/red-dress.png')
  assert.ok(uploadedBufferRef && uploadedBufferRef.every(byte => byte === 0), 'upload buffer must be zeroed in finally')

  // banana_upload_image: rejects oversized base64 (> 20 MiB)
  const hugeBase64 = 'A'.repeat(Math.ceil(((MCP_MAX_BASE64_UPLOAD_BYTES + 1024) * 4) / 3))
  const oversized = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 13, method: 'tools/call', params: {
      name: 'banana_upload_image',
      arguments: { imageBase64: hugeBase64, filename: 'huge.png' },
    },
  }, deps)
  assert.equal((oversized.response as any).result.isError, true)
  assert.match((oversized.response as any).result.content[0].text, /POST \/api\/mcp\/upload/)

  // banana_run_pipeline auto-resolves single image-input node & saved revision
  const startedRun = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 14, method: 'tools/call', params: {
      name: 'banana_run_pipeline',
      arguments: {
        pipelineId: fakePipelineId,
        inputImages: ['/images/u/red-dress.png'],
      },
    },
  }, deps)
  assert.equal((startedRun.response as any).result.isError, undefined)
  assert.equal(pipelineStartPayload.revision, 7)
  assert.equal(pipelineStartPayload.batchInputNodeId, 'img-in')
  assert.deepEqual(pipelineStartPayload.inputImages, ['/images/u/red-dress.png'])

  // banana_get_pipeline_run polls until terminal status
  const polledRun = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 15, method: 'tools/call', params: {
      name: 'banana_get_pipeline_run',
      arguments: { runId: fakeRunId, waitSeconds: 5 },
    },
  }, deps)
  assert.equal(pipelinePolls, 2)
  assert.equal((polledRun.response as any).result.structuredContent.run.status, 'succeeded')

  // banana_generate_image preserves exact-price hold
  const generated = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 16, method: 'tools/call', params: {
      name: 'banana_generate_image',
      arguments: {
        prompt: 'Budapest studio photo',
        model: 'google/gemini-3.1-flash-image',
        inputImages: ['/images/u/red-dress.png'],
        aspectRatio: '4:5',
        resolution: '2K',
      },
    },
  }, deps)
  assert.equal((generated.response as any).result.structuredContent.obj[0].outputImage, null)

  // banana_get_generation returns confirmed URL
  const fetchedGen = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 17, method: 'tools/call', params: {
      name: 'banana_get_generation',
      arguments: { id: 42 },
    },
  }, deps)
  assert.equal((fetchedGen.response as any).result.structuredContent.item.outputImage, '/images/u/out-42.webp')

  // banana_remove_background & banana_get_background_removal ($0 local)
  const bgEnqueue = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 18, method: 'tools/call', params: {
      name: 'banana_remove_background',
      arguments: { sourceUrl: '/images/u/red-dress.png', model: 'birefnet-lite' },
    },
  }, deps)
  assert.equal(bgRemovedEnqueued.model, 'birefnet-lite')
  assert.equal(bgKicked, 1)
  assert.equal((bgEnqueue.response as any).result.structuredContent.job.priceSource, 'local-processing')

  // banana_get_image returns native MCP image block for <= 4 MiB
  const previewImg = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 19, method: 'tools/call', params: {
      name: 'banana_get_image',
      arguments: { url: '/images/u/out-42.webp' },
    },
  }, deps)
  const imgContent = (previewImg.response as any).result.content
  assert.equal(imgContent[0].type, 'image')
  assert.equal(imgContent[0].mimeType, 'image/webp')

  // banana_get_image omits inline bytes when > 4 MiB and returns /api/mcp/download hint
  const hugeImg = await handleMcpJsonRpc(ACTOR, {
    jsonrpc: '2.0', id: 20, method: 'tools/call', params: {
      name: 'banana_get_image',
      arguments: { url: '/images/u/huge.png', previewWidth: 'original' },
    },
  }, deps)
  const hugeResult = (hugeImg.response as any).result
  assert.equal(hugeResult.content.length, 1)
  assert.equal(hugeResult.content[0].type, 'text')
  assert.equal(hugeResult.structuredContent.inlineOmitted, true)
  assert.match(hugeResult.structuredContent.downloadEndpoint, /^\/api\/mcp\/download\?url=/)

  // McpGetImageInputSchema rejects combined previewWidth + format
  assert.equal(
    McpGetImageInputSchema.safeParse({ url: '/images/u/a.webp', previewWidth: 960, format: 'png' }).success,
    false,
  )
})

test('sanitizeMcpErrorMessage redacts tokens, paths, base64 data URLs, and 5xx internals', () => {
  const secret = createMcpApiToken()
  const redacted = sanitizeMcpErrorMessage(
    new Error(`Failed with Bearer ${secret} and ${secret} at C:\\Users\\secret\\file.ts and /home/app/secret.png data:image/png;base64,AAAA`),
  )
  assert.ok(!redacted.includes(secret))
  assert.ok(!redacted.includes('C:\\Users'))
  assert.ok(!redacted.includes('/home/app'))
  assert.ok(!redacted.includes('AAAA'))
  assert.match(redacted, /\[redacted/)

  const serverErr = sanitizeMcpErrorMessage({ statusCode: 500, message: 'PG password leaked' })
  assert.ok(!serverErr.includes('PG password'))
  assert.match(serverErr, /Server error/)
})

test('AccountMcpTokens.vue renders cleanly in SSR for English and Hungarian', async () => {
  const root = new URL('../', import.meta.url)
  const componentUrl = new URL('app/components/AccountMcpTokens.vue', root)

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('~~/')) {
        return nextResolve(new URL(`${specifier.slice(3)}.ts`, root).href, context)
      }
      if (specifier === '../utils/uiMessage') {
        return nextResolve(new URL('app/utils/uiMessage.ts', root).href, context)
      }
      return nextResolve(specifier, context)
    },
    load(url, context, nextLoad) {
      if (url === componentUrl.href) {
        const filename = fileURLToPath(url)
        const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
        const compiled = compileScript(descriptor, { id: filename, inlineTemplate: true })
        const preamble = [
          `import { computed, onBeforeUnmount, onMounted, onServerPrefetch, reactive, ref, watch } from 'vue';`,
          `import { useI18n } from 'vue-i18n';`,
          `const useAccount = () => ({ account: ref({ userId: 'u1', username: 'apuka' }), epoch: ref(1), identity: ref('u1') });`,
          `const useRequestURL = () => new URL('https://banana.princessfashion.hu/account');`,
          `const $fetch = async () => ({ tokens: [] });`,
        ].join('\n')
        return {
          format: 'module',
          shortCircuit: true,
          source: stripTypeScriptTypes(`${preamble}\n${compiled.content}`),
        }
      }
      return nextLoad(url, context)
    },
  })

  const { default: AccountMcpTokens } = await import(componentUrl.href)

  for (const locale of ['en', 'hu'] as const) {
    const warnings: string[] = []
    const app = createSSRApp({ render: () => h(AccountMcpTokens) })
    app.component('UIcon', { props: ['name'], render: () => h('span') })
    app.use(createI18n({
      legacy: false,
      locale,
      fallbackLocale: 'en',
      messages: { en: localeMessages('en'), hu: localeMessages('hu') } as any,
    }))
    app.config.warnHandler = msg => warnings.push(msg)
    const html = await renderToString(app)
    assert.deepEqual(warnings, [], `${locale} SSR warnings: ${warnings.join('; ')}`)
    assert.match(html, /https:\/\/banana\.princessfashion\.hu\/api\/mcp/)
    if (locale === 'hu') {
      assert.match(html, /Távoli MCP hozzáférési tokenek/)
    } else {
      assert.match(html, /Remote MCP access tokens/)
    }
  }
})

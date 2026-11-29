import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  IMAGE_MODEL_PROFILES,
  IMAGE_MODEL_PROVIDERS,
  SUPPORTED_IMAGE_MODEL_IDS,
  type ImageModelProfile,
} from '../../schemas/image-generation'
import {
  MCP_DEFAULT_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  McpGenerateImageInputSchema,
  McpGetBackgroundRemovalInputSchema,
  McpGetGenerationInputSchema,
  McpGetImageInputSchema,
  McpGetPipelineRunInputSchema,
  McpListAssetsInputSchema,
  McpListModelsInputSchema,
  McpListPeopleInputSchema,
  McpListPipelinesInputSchema,
  McpRemoveBackgroundInputSchema,
  McpRunPipelineInputSchema,
  McpUploadImageInputSchema,
  buildMcpImageGenerationRequest,
} from '../../schemas/mcp'
import { BACKGROUND_REMOVAL_MODELS, getBackgroundRemovalModel } from '../../schemas/background-removal-models'
import { hasConfirmedGenerationPrice } from '../../schemas/generation-billing'
import type { PipelineNode, PipelineRunStatus } from '../../schemas/pipelines'
import type { BackgroundRemovalStatus } from '../../schemas/background-removal'
import type { AuthContext } from './accountSession'
import { createAccountBilling } from './accountBilling'
import { refreshPendingAccountBilling, reconcilePendingAccountBilling } from './reconcilePendingAccountBilling'
import { enrichImageModelInfo, getImageModelCapabilities, useGateway, type GatewayModelInfo } from './useGateway'
import { useUserFS } from './useUserFS'
import { withUploadSlot, type BufferedUploadFile } from './uploadPolicy'
import { createPeopleRepository } from './peopleRepository'
import { createPipelineRepository } from './pipelineRepository'
import { createPipelineExecutor } from './pipelineRunner'
import { runAccountImageGeneration } from './imageGenerationService'
import { useDB } from './useDB'
import { publicGeneration } from './generationVisibility'
import { createBackgroundRemovalRepository } from './backgroundRemovalJobs'
import { kickBackgroundRemovalQueue } from './backgroundRemovalRunner'

export const MCP_MAX_BASE64_UPLOAD_BYTES = 20 * 1024 * 1024
export const MCP_MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024
const MCP_POLL_INTERVAL_MS = 2000

const LIVE_PIPELINE_STATUSES = new Set<PipelineRunStatus>(['queued', 'running', 'awaiting-price'])
const LIVE_BG_REMOVAL_STATUSES = new Set<BackgroundRemovalStatus>(['queued', 'running'])

export type JsonRpcId = string | number | null

export type JsonRpcSuccess = {
  jsonrpc: '2.0'
  id: JsonRpcId
  result: unknown
}

export type JsonRpcFailure = {
  jsonrpc: '2.0'
  id: JsonRpcId
  error: {
    code: number
    message: string
    data?: unknown
  }
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure

export type McpToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export type McpToolResult = {
  content: McpToolContent[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

export type McpToolDefinition = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
}

export type McpServerDeps = {
  refreshPendingAccountBilling?: typeof refreshPendingAccountBilling
  reconcilePendingAccountBilling?: typeof reconcilePendingAccountBilling
  createAccountBilling?: typeof createAccountBilling
  useGateway?: typeof useGateway
  useUserFS?: typeof useUserFS
  withUploadSlot?: typeof withUploadSlot
  createPeopleRepository?: typeof createPeopleRepository
  createPipelineRepository?: typeof createPipelineRepository
  createPipelineExecutor?: typeof createPipelineExecutor
  runAccountImageGeneration?: typeof runAccountImageGeneration
  useDB?: typeof useDB
  createBackgroundRemovalRepository?: typeof createBackgroundRemovalRepository
  kickBackgroundRemovalQueue?: typeof kickBackgroundRemovalQueue
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export const MCP_SERVER_INSTRUCTIONS = [
  'You are connected to the remote Banana Product Imagery MCP server.',
  'All image references use canonical /images/... paths scoped to the authenticated user.',
  'Preferred transfer pattern for shell-capable clients: upload local photos via multipart POST /api/mcp/upload (Authorization: Bearer <token>) and download full-resolution WebP/PNG files to disk via GET /api/mcp/download?url=/images/...&format=webp|png.',
  'Pure MCP clients can upload via banana_upload_image (base64 up to 20 MiB) and visually inspect outputs via banana_get_image (default 960px WebP preview).',
  'Generated outputs remain held until exact AI Gateway billing settles (billingState === "confirmed"). If an output is held/pending, poll banana_get_generation before downloading or reusing it.',
  'Pipelines execute durably in the background pipeline worker; start with banana_run_pipeline and poll with banana_get_pipeline_run(waitSeconds: 15).',
  'Local BiRefNet background removal ($0 local CPU processing) runs via banana_remove_background and banana_get_background_removal.',
].join(' ')

export const MCP_TOOL_DEFINITIONS: readonly McpToolDefinition[] = [
  {
    name: 'banana_whoami',
    description: 'Verify MCP connection and Bearer token authentication. Returns the signed-in user, organization, role, and current credit balance.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'banana_list_models',
    description: 'List supported image generation models with exact IDs, live AI Gateway availability, pricing, transparent-background capability, and primaryControls (supported aspect ratios, 1K-4K resolution tiers, quality options).',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', enum: [...IMAGE_MODEL_PROVIDERS], description: 'Optional provider filter.' },
        search: { type: 'string', description: 'Optional search substring matching model ID, name, or description.' },
        transparentOnly: { type: 'boolean', description: 'If true, only return models supporting true alpha-channel transparent background output.' },
        refresh: { type: 'boolean', description: 'If true, bypass cached Gateway model catalog.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'banana_list_assets',
    description: 'Browse uploaded, generated, processed, or shared image assets and folders visible to the authenticated user.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['all', 'uploads', 'generated', 'shared'], default: 'all' },
        path: { type: 'string', default: '/', description: 'Logical folder path (for example "/" or "/dresses").' },
        folderId: { type: 'string', format: 'uuid', description: 'Optional folder UUID.' },
        query: { type: 'string', default: '', description: 'Optional filename search filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
        cursor: { type: 'string', description: 'Pagination cursor returned by a previous call.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'banana_upload_image',
    description: 'Upload a validated image file (base64, up to 20 MiB decoded) to the user\'s private S3 storage and return its canonical /images/... URL. For large/batch local uploads, shell clients should prefer POST /api/mcp/upload.',
    inputSchema: {
      type: 'object',
      properties: {
        imageBase64: { type: 'string', description: 'Raw base64 or data:image/...;base64,... image bytes (max 20 MiB decoded).' },
        filename: { type: 'string', description: 'Filename including extension, e.g. "dress-front.jpg".' },
        folderPath: { type: 'string', default: '/', description: 'Optional destination folder path (default "/").' },
      },
      required: ['imageBase64', 'filename'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'banana_list_people',
    description: 'List private or shared People profiles (models/brand faces) or inspect one personId with their live confirmed reference photo URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['mine', 'shared'], default: 'mine' },
        search: { type: 'string', default: '' },
        personId: { type: 'string', format: 'uuid', description: 'Optional person UUID to fetch full details and live photo URLs.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 25 },
        cursor: { type: 'string' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'banana_list_pipelines',
    description: 'List saved image-processing Pipelines or inspect one pipelineId including its input node IDs and required parameters.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', default: '' },
        pipelineId: { type: 'string', format: 'uuid', description: 'Optional pipeline UUID to inspect node definitions and required inputs.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 25 },
        cursor: { type: 'string' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'banana_run_pipeline',
    description: 'Queue a durable background run of a saved Pipeline (paid work executes in the dedicated pipeline worker). Returns the run ID and initial status; poll with banana_get_pipeline_run.',
    inputSchema: {
      type: 'object',
      properties: {
        pipelineId: { type: 'string', format: 'uuid' },
        revision: { type: 'integer', minimum: 1, description: 'Optional saved revision fence; defaults to the pipeline\'s current revision.' },
        inputs: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Map of input node ID to value (text string for text-input, /images/... path for image-input).',
        },
        batchInputNodeId: { type: 'string', description: 'Image-input node ID receiving inputImages. Auto-detected if omitted and the pipeline has exactly one image-input node.' },
        inputImages: {
          type: 'array',
          items: { type: 'string' },
          description: 'Canonical /images/... paths to process as independent batch items.',
        },
        targetNodeId: { type: 'string', description: 'Optional node ID to run only up to that node.' },
        idempotencyKey: { type: 'string', format: 'uuid', description: 'Optional UUID to make retries idempotent.' },
      },
      required: ['pipelineId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'banana_get_pipeline_run',
    description: 'Fetch a Pipeline run\'s current status, step outputs (confirmed /images/... URLs), errors, and confirmed cost. Can wait up to 20 seconds for live runs.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string', format: 'uuid' },
        waitSeconds: { type: 'integer', minimum: 0, maximum: 20, default: 0, description: 'Optional bounded wait (0-20s) while the run is queued/running/awaiting-price.' },
      },
      required: ['runId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'banana_generate_image',
    description: 'Run a paid image generation job through AI Gateway using an exact model profile. Defaults to 9:16 where supported. Enforces strict model primaryControls, credit limits, and exact-price hold.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed text prompt describing the desired product photo or edit.' },
        model: { type: 'string', default: 'google/gemini-3.1-flash-image', description: 'Exact model ID from banana_list_models.' },
        inputImages: { type: 'array', items: { type: 'string' }, description: 'Primary product / source image /images/... paths (each item runs an independent job).' },
        modelImages: { type: 'array', items: { type: 'string' }, description: 'Shared reference image /images/... paths attached to every job.' },
        maskImage: { type: 'string', description: 'Optional mask /images/... path for models that support masks.' },
        saveFormat: { type: 'string', enum: ['webp', 'png', 'original'], default: 'webp' },
        personId: { type: 'string', format: 'uuid', description: 'Optional People profile UUID (attaches confirmed profile photos as references and links the output when owned).' },
        personPictureCount: { type: 'integer', minimum: 1, maximum: 4 },
        aspectRatio: { type: 'string', description: 'Target aspect ratio supported by the model (e.g. "9:16", "4:5", "1:1").' },
        resolution: { type: 'string', description: 'Target resolution tier supported by the model (e.g. "1K", "2K", "3K", "4K").' },
        size: { type: 'string', description: 'Explicit WIDTHxHEIGHT string for OpenAI / FLUX size-based models.' },
        quality: { type: 'string', description: 'Quality level for models that support it (e.g. "low", "medium", "high", "max", "auto").' },
        background: { type: 'string', enum: ['auto', 'opaque', 'transparent'], description: 'Background mode for models supporting it.' },
        settings: { type: 'object', description: 'Optional advanced model-specific settings object matching the exact profile Zod schema.' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'banana_get_generation',
    description: 'Fetch a generation record by numeric ID and optionally reconcile pending Gateway billing so held output URLs unlock once exact price confirms.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', minimum: 1 },
        refreshBilling: { type: 'boolean', default: true },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: 'banana_remove_background',
    description: 'Enqueue $0 local CPU BiRefNet background removal on an authorized /images/... asset, producing a transparent PNG cutout without debiting user credit.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceUrl: { type: 'string', description: 'Canonical /images/... path of the source image.' },
        model: { type: 'string', enum: BACKGROUND_REMOVAL_MODELS.map(m => m.id), default: 'birefnet-lite' },
        idempotencyKey: { type: 'string', format: 'uuid' },
      },
      required: ['sourceUrl'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'banana_get_background_removal',
    description: 'Check a local BiRefNet background-removal job status and output transparent PNG URL. Can wait up to 20 seconds.',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string', format: 'uuid' },
        waitSeconds: { type: 'integer', minimum: 0, maximum: 20, default: 0 },
      },
      required: ['jobId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'banana_get_image',
    description: 'Fetch an authorized /images/... image as a native MCP image block (default 960px WebP preview) for visual quality inspection. Enforces exact-price hold and a 4 MiB inline cap; for larger originals use GET /api/mcp/download.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Canonical /images/... path.' },
        previewWidth: {
          oneOf: [
            { type: 'integer', enum: [160, 480, 960, 1600] },
            { type: 'string', enum: ['original'] },
          ],
          description: 'Preview width in px (default 960) or "original". Cannot be combined with format.',
        },
        format: {
          type: 'string',
          enum: ['webp', 'png'],
          description: 'Optional full-resolution output format ("webp" or "png"). Cannot be combined with a numeric previewWidth.',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
]

export function sanitizeMcpErrorMessage(error: unknown): string {
  let raw = 'Request failed.'
  if (typeof error === 'string') {
    raw = error
  } else if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    const data = record.data && typeof record.data === 'object' ? (record.data as Record<string, unknown>) : undefined
    const statusCode = Number(record.statusCode ?? data?.statusCode)
    if (statusCode >= 500) {
      return 'Server error while processing the request. Try again shortly.'
    }
    const candidate = record.statusMessage ?? data?.message ?? record.message
    if (typeof candidate === 'string' && candidate.trim()) raw = candidate
  }
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\bbnt_[A-Za-z0-9_-]{8,}\b/g, '[redacted token]')
    .replace(/[A-Za-z]:\\[^\r\n"']*/g, '[internal path]')
    .replace(/\/(?:Users|home|var|tmp|app|workspace|data|etc)\/[^\r\n"']*/g, '[internal path]')
    .replace(/data:[^;,\s]+;base64,[A-Za-z0-9+/=]+/gi, '[redacted image data]')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 1200) || 'Request failed.'
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function textResult(data: unknown, isError = false): McpToolResult {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  return {
    content: [{ type: 'text', text }],
    ...(data && typeof data === 'object' && !Array.isArray(data) && !isError
      ? { structuredContent: data as Record<string, unknown> }
      : {}),
    ...(isError ? { isError: true } : {}),
  }
}

function summarizePipelineInputs(nodes: PipelineNode[]) {
  return nodes
    .filter((node): node is Extract<PipelineNode, { type: 'image-input' | 'text-input' }> =>
      node.type === 'image-input' || node.type === 'text-input',
    )
    .map(node => ({
      nodeId: node.id,
      type: node.type,
      label: node.label,
      required: node.config.required,
      ...(node.type === 'image-input'
        ? { defaultImage: node.config.defaultImage ?? null }
        : { defaultValue: node.config.defaultValue ?? '' }),
    }))
}

function decodeBase64Image(raw: string): { buffer: Buffer; declaredMime: string } {
  let declaredMime = 'application/octet-stream'
  let payload = raw.trim()
  const dataUrlMatch = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(payload)
  if (dataUrlMatch) {
    declaredMime = dataUrlMatch[1]!.toLowerCase()
    payload = dataUrlMatch[2]!
  }
  const compact = payload.replace(/\s+/g, '')
  if (!compact || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) {
    throw new Error('imageBase64 is not valid base64 data.')
  }
  const estimatedBytes = Math.floor((compact.length * 3) / 4) - (compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0)
  if (estimatedBytes < 8) {
    throw new Error('Uploaded image payload is too small.')
  }
  if (estimatedBytes > MCP_MAX_BASE64_UPLOAD_BYTES) {
    throw new Error(
      `Decoded image exceeds the ${Math.floor(MCP_MAX_BASE64_UPLOAD_BYTES / (1024 * 1024))} MiB base64 MCP limit. Use multipart POST /api/mcp/upload for larger files.`,
    )
  }
  const buffer = Buffer.from(compact, 'base64')
  if (buffer.byteLength > MCP_MAX_BASE64_UPLOAD_BYTES) {
    throw new Error(
      `Decoded image exceeds the ${Math.floor(MCP_MAX_BASE64_UPLOAD_BYTES / (1024 * 1024))} MiB base64 MCP limit. Use multipart POST /api/mcp/upload for larger files.`,
    )
  }
  return { buffer, declaredMime }
}

function sanitizeUploadFilename(value: string): string {
  const base = path.basename(value).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200)
  if (!base || base === '.' || base === '..') {
    throw new Error('A valid image filename is required.')
  }
  return base
}

function modelCapabilitiesFor(profile: ImageModelProfile) {
  return {
    referenceInputScope: 'images-only' as const,
    ...getImageModelCapabilities({ id: profile.id, name: profile.name, provider: profile.provider }),
    warnings: [...profile.warnings, ...(profile.lifecycleNote ? [profile.lifecycleNote] : [])],
  }
}

function formatZodIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const first = issues[0]
  if (!first) return 'Invalid tool arguments.'
  const field = first.path.length ? first.path.map(String).join('.') : 'arguments'
  return `${field}: ${first.message}`
}

async function executeTool(
  actor: AuthContext,
  name: string,
  rawArgs: unknown,
  deps: McpServerDeps,
  signal?: AbortSignal,
): Promise<McpToolResult> {
  const argsObj = rawArgs === undefined ? {} : rawArgs
  if (!argsObj || typeof argsObj !== 'object' || Array.isArray(argsObj)) {
    return textResult('Tool arguments must be a JSON object.', true)
  }

  const sleep = deps.sleep ?? defaultSleep

  switch (name) {
    case 'banana_whoami': {
      if (Object.keys(argsObj).length > 0) {
        return textResult('banana_whoami does not accept arguments.', true)
      }
      await (deps.refreshPendingAccountBilling ?? refreshPendingAccountBilling)(actor)
      const balance = await (deps.createAccountBilling ?? createAccountBilling)().balanceFor(actor)
      return textResult({
        authenticated: true,
        user: {
          id: actor.userId,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          organizationId: actor.organizationId,
          organizationName: actor.organizationName,
        },
        balance,
        endpoints: {
          mcp: '/api/mcp',
          upload: '/api/mcp/upload',
          download: '/api/mcp/download',
        },
      })
    }

    case 'banana_list_models': {
      const parsed = McpListModelsInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const gateway = await (deps.useGateway ?? useGateway)()
      if (parsed.data.refresh) gateway.invalidateModelCache()
      let catalog = new Map<string, GatewayModelInfo>()
      let catalogError: string | undefined
      try {
        catalog = new Map((await gateway.listModels()).map(model => [model.id, model]))
      } catch (error) {
        catalogError = sanitizeMcpErrorMessage(error)
      }
      let items = SUPPORTED_IMAGE_MODEL_IDS.map(id => {
        const profile = IMAGE_MODEL_PROFILES[id]
        const live = catalog.get(id)
        const enriched = live ? enrichImageModelInfo(live) : undefined
        return {
          id,
          name: profile.name,
          provider: profile.provider,
          lifecycle: profile.lifecycle,
          available: !!live,
          catalogStatus: catalogError ? 'unknown' as const : (live ? 'available' as const : 'unavailable' as const),
          supportsTransparentBackground: profile.supportsTransparentBackground,
          maxReferenceImages: profile.maxReferenceImages,
          supportsMask: profile.supportsMask,
          primaryControls: profile.primaryControls,
          pricing: live?.pricing ?? null,
          pricingDetails: enriched?.pricingDetails ?? null,
          capabilities: modelCapabilitiesFor(profile),
        }
      })
      if (parsed.data.provider) items = items.filter(item => item.provider === parsed.data.provider)
      if (parsed.data.transparentOnly) items = items.filter(item => item.supportsTransparentBackground)
      if (parsed.data.search) {
        const q = parsed.data.search.toLowerCase()
        items = items.filter(item =>
          item.id.toLowerCase().includes(q)
          || item.name.toLowerCase().includes(q),
        )
      }
      return textResult({
        ok: !catalogError,
        total: items.length,
        ...(catalogError ? { catalogError } : {}),
        models: items,
      })
    }

    case 'banana_list_assets': {
      const parsed = McpListAssetsInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const fs = await (deps.useUserFS ?? useUserFS)(actor)
      const page = await fs.listAssets(parsed.data)
      return textResult(page)
    }

    case 'banana_upload_image': {
      const parsed = McpUploadImageInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const filename = sanitizeUploadFilename(parsed.data.filename)
      const { buffer, declaredMime } = decodeBase64Image(parsed.data.imageBase64)
      const uploadFile: BufferedUploadFile = {
        name: 'files',
        filename,
        type: declaredMime,
        data: buffer,
      }
      try {
        const asset = await (deps.withUploadSlot ?? withUploadSlot)(async () => {
          const fs = await (deps.useUserFS ?? useUserFS)(actor)
          return fs.saveUpload(parsed.data.folderPath, uploadFile)
        })
        return textResult({ ok: true, asset })
      } finally {
        uploadFile.data.fill(0)
        uploadFile.data = Buffer.alloc(0)
      }
    }

    case 'banana_list_people': {
      const parsed = McpListPeopleInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const repo = (deps.createPeopleRepository ?? createPeopleRepository)(actor)
      if (parsed.data.personId) {
        const person = await repo.requirePerson(parsed.data.personId)
        if (person.userId === actor.userId) {
          await (deps.refreshPendingAccountBilling ?? refreshPendingAccountBilling)(actor)
        }
        const detail = await repo.get(parsed.data.personId, {
          limit: parsed.data.limit,
          ...(parsed.data.cursor ? { cursor: parsed.data.cursor } : {}),
        })
        return textResult(detail)
      }
      const list = await repo.list({
        scope: parsed.data.scope,
        search: parsed.data.search,
        limit: parsed.data.limit,
        ...(parsed.data.cursor ? { cursor: parsed.data.cursor } : {}),
      })
      return textResult(list)
    }

    case 'banana_list_pipelines': {
      const parsed = McpListPipelinesInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const repo = (deps.createPipelineRepository ?? createPipelineRepository)(actor)
      if (parsed.data.pipelineId) {
        const { pipeline } = await repo.get(parsed.data.pipelineId)
        return textResult({
          pipeline: {
            id: pipeline.id,
            name: pipeline.name,
            description: pipeline.description,
            revision: pipeline.revision,
            createdAt: pipeline.createdAt,
            updatedAt: pipeline.updatedAt,
            inputNodes: summarizePipelineInputs(pipeline.definition.nodes),
            nodeCount: pipeline.definition.nodes.length,
            nodes: pipeline.definition.nodes.map(node => ({
              id: node.id,
              type: node.type,
              label: node.label,
            })),
          },
        })
      }
      const list = await repo.list({
        search: parsed.data.search,
        limit: parsed.data.limit,
        ...(parsed.data.cursor ? { cursor: parsed.data.cursor } : {}),
      })
      return textResult({
        pipelines: list.pipelines.map(pipeline => ({
          id: pipeline.id,
          name: pipeline.name,
          description: pipeline.description,
          revision: pipeline.revision,
          updatedAt: pipeline.updatedAt,
          inputNodes: summarizePipelineInputs(pipeline.definition.nodes),
        })),
        nextCursor: list.nextCursor,
      })
    }

    case 'banana_run_pipeline': {
      const parsed = McpRunPipelineInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const repo = (deps.createPipelineRepository ?? createPipelineRepository)(actor)
      const { pipeline } = await repo.get(parsed.data.pipelineId)
      const revision = parsed.data.revision ?? pipeline.revision
      let batchInputNodeId = parsed.data.batchInputNodeId
      if (parsed.data.inputImages.length > 0 && !batchInputNodeId) {
        const imageInputs = pipeline.definition.nodes.filter(node => node.type === 'image-input')
        if (imageInputs.length === 1) {
          batchInputNodeId = imageInputs[0]!.id
        } else if (imageInputs.length > 1) {
          return textResult(
            `This pipeline has multiple image-input nodes (${imageInputs.map(n => `${n.id} ("${n.label}")`).join(', ')}). Specify batchInputNodeId.`,
            true,
          )
        }
      }
      const started = await repo.start(parsed.data.pipelineId, {
        revision,
        idempotencyKey: parsed.data.idempotencyKey ?? randomUUID(),
        ...(batchInputNodeId ? { batchInputNodeId } : {}),
        inputImages: parsed.data.inputImages,
        inputs: parsed.data.inputs,
        ...(parsed.data.targetNodeId ? { targetNodeId: parsed.data.targetNodeId } : {}),
      })
      return textResult(started)
    }

    case 'banana_get_pipeline_run': {
      const parsed = McpGetPipelineRunInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const repo = (deps.createPipelineRepository ?? createPipelineRepository)(actor)
      const executor = (deps.createPipelineExecutor ?? createPipelineExecutor)(actor, repo)
      const deadline = Date.now() + parsed.data.waitSeconds * 1000
      let result = await executor.get(parsed.data.runId)
      while (LIVE_PIPELINE_STATUSES.has(result.run.status) && Date.now() < deadline && !signal?.aborted) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        await sleep(Math.min(MCP_POLL_INTERVAL_MS, remaining), signal)
        if (signal?.aborted) break
        result = await executor.get(parsed.data.runId)
      }
      return textResult(result)
    }

    case 'banana_generate_image': {
      const parsed = McpGenerateImageInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const { request, requestedModel } = buildMcpImageGenerationRequest(parsed.data)
      const response = await (deps.runAccountImageGeneration ?? runAccountImageGeneration)(actor, request, {
        requestedModel,
        signal,
      })
      return textResult(response)
    }

    case 'banana_get_generation': {
      const parsed = McpGetGenerationInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const db = await (deps.useDB ?? useDB)(undefined, actor)
      let row = await db.getSystemPrompt(parsed.data.id)
      if (!row) return textResult('Generation not found.', true)
      if (parsed.data.refreshBilling && !hasConfirmedGenerationPrice(row) && row.gatewayGenerationId) {
        await (deps.reconcilePendingAccountBilling ?? reconcilePendingAccountBilling)(actor, {
          generationId: row.id,
          limit: 1,
          lookupTimeoutMs: 10_000,
        })
        row = (await db.getSystemPrompt(row.id)) ?? row
      }
      return textResult({
        ok: true,
        item: publicGeneration({
          ...row,
          outputImage: row.outputImage || null,
          status: row.status ?? (row.errors ? 'failed' : 'succeeded'),
        }),
      })
    }

    case 'banana_remove_background': {
      const parsed = McpRemoveBackgroundInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const fs = await (deps.useUserFS ?? useUserFS)(actor)
      const source = await fs.assetByUrl(parsed.data.sourceUrl)
      if (source.kind !== 'file' || !source.id) {
        return textResult('Source image not found.', true)
      }
      const profile = getBackgroundRemovalModel(parsed.data.model)
      const job = await (deps.createBackgroundRemovalRepository ?? createBackgroundRemovalRepository)().enqueue(actor, {
        sourceUrl: parsed.data.sourceUrl,
        model: parsed.data.model,
        idempotencyKey: parsed.data.idempotencyKey ?? randomUUID(),
        sourceAssetId: source.id,
        modelVersion: profile.version,
      })
      void (deps.kickBackgroundRemovalQueue ?? kickBackgroundRemovalQueue)()
      return textResult({ ok: true, job })
    }

    case 'banana_get_background_removal': {
      const parsed = McpGetBackgroundRemovalInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const repo = (deps.createBackgroundRemovalRepository ?? createBackgroundRemovalRepository)()
      const kick = deps.kickBackgroundRemovalQueue ?? kickBackgroundRemovalQueue
      const deadline = Date.now() + parsed.data.waitSeconds * 1000
      let job = await repo.get(actor, parsed.data.jobId)
      void kick()
      while (LIVE_BG_REMOVAL_STATUSES.has(job.status) && Date.now() < deadline && !signal?.aborted) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        await sleep(Math.min(MCP_POLL_INTERVAL_MS, remaining), signal)
        if (signal?.aborted) break
        job = await repo.get(actor, parsed.data.jobId)
      }
      return textResult({ ok: true, job })
    }

    case 'banana_get_image': {
      const parsed = McpGetImageInputSchema.safeParse(argsObj)
      if (!parsed.success) return textResult(formatZodIssues(parsed.error.issues), true)
      const fs = await (deps.useUserFS ?? useUserFS)(actor)
      const format = parsed.data.format
      const preview = format !== undefined
        ? undefined
        : parsed.data.previewWidth === 'original'
          ? undefined
          : (parsed.data.previewWidth ?? 960)
      const image = format
        ? await fs.getImageForDelivery(parsed.data.url, undefined, undefined, format)
        : await fs.getImageForDelivery(parsed.data.url, preview, undefined)
      if (image.notModified) {
        return textResult('Image was unexpectedly returned as notModified.', true)
      }
      const metadata = {
        url: parsed.data.url,
        mimeType: image.mimeType,
        bytes: image.buffer.byteLength,
        width: image.width,
        height: image.height,
        mode: format ? `format:${format}` : preview ? `preview:${preview}` : 'original',
        downloadEndpoint: `/api/mcp/download?url=${encodeURIComponent(parsed.data.url)}${format ? `&format=${format}` : ''}`,
      }
      if (image.buffer.byteLength > MCP_MAX_INLINE_IMAGE_BYTES) {
        return textResult({
          ...metadata,
          inlineOmitted: true,
          message: `Image is ${(image.buffer.byteLength / (1024 * 1024)).toFixed(2)} MiB, exceeding the 4 MiB MCP inline image limit. Call banana_get_image with previewWidth: 960 or 1600 to inspect visually, or download full-res via GET ${metadata.downloadEndpoint} with your Bearer token.`,
        })
      }
      return {
        content: [
          {
            type: 'image',
            data: image.buffer.toString('base64'),
            mimeType: image.mimeType,
          },
          {
            type: 'text',
            text: JSON.stringify(metadata, null, 2),
          },
        ],
        structuredContent: metadata,
      }
    }

    default:
      return textResult(`Unknown tool '${name}'. Call tools/list to see supported tools.`, true)
  }
}

export type McpDispatchOutcome = {
  response: JsonRpcResponse | null
  negotiatedProtocolVersion?: string
}

export async function handleMcpJsonRpc(
  actor: AuthContext,
  payload: unknown,
  deps: McpServerDeps = {},
  signal?: AbortSignal,
): Promise<McpDispatchOutcome> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      response: {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request: expected a JSON-RPC 2.0 object.' },
      },
    }
  }

  const msg = payload as Record<string, unknown>
  const hasId = 'id' in msg && msg.id !== undefined
  const id: JsonRpcId = hasId && (typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null)
    ? msg.id
    : null

  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !msg.method.trim()) {
    if (!hasId) return { response: null }
    return {
      response: {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request: jsonrpc "2.0" and method are required.' },
      },
    }
  }

  if (hasId && typeof msg.id !== 'string' && typeof msg.id !== 'number' && msg.id !== null) {
    return {
      response: {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request: id must be a string, number, or null.' },
      },
    }
  }

  const method = msg.method
  const params = msg.params

  // JSON-RPC notifications (no id) never produce a response body.
  if (!hasId) {
    return { response: null }
  }

  if (method === 'initialize') {
    const requestedVersion = params && typeof params === 'object' && typeof (params as Record<string, unknown>).protocolVersion === 'string'
      ? (params as Record<string, unknown>).protocolVersion as string
      : undefined
    const negotiated = requestedVersion && (MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requestedVersion)
      ? requestedVersion
      : MCP_DEFAULT_PROTOCOL_VERSION
    return {
      negotiatedProtocolVersion: negotiated,
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
          instructions: MCP_SERVER_INSTRUCTIONS,
        },
      },
    }
  }

  if (method === 'ping') {
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {},
      },
    }
  }

  if (method === 'tools/list') {
    return {
      response: {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOL_DEFINITIONS,
        },
      },
    }
  }

  if (method === 'tools/call') {
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: tools/call expects an object with name and arguments.' },
        },
      }
    }
    const callParams = params as Record<string, unknown>
    if (typeof callParams.name !== 'string' || !callParams.name.trim()) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: tool name is required.' },
        },
      }
    }
    try {
      const result = await executeTool(actor, callParams.name, callParams.arguments, deps, signal)
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result,
        },
      }
    } catch (error) {
      return {
        response: {
          jsonrpc: '2.0',
          id,
          result: textResult(sanitizeMcpErrorMessage(error), true),
        },
      }
    }
  }

  return {
    response: {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    },
  }
}

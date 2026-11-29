import {
  createError,
  defineEventHandler,
  getHeader,
  getMethod,
  readBody,
  send,
  setHeader,
  setResponseStatus,
} from 'h3'
import {
  MCP_DEFAULT_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
} from '../../../schemas/mcp'
import { installBoundedRawBody } from '../../utils/boundedRequestBody'
import { useMcpAuth } from '../../utils/mcpTokens'
import { handleMcpJsonRpc } from '../../utils/mcpServer'

// Allows up to 20 MiB base64-encoded image uploads inside JSON-RPC tool calls
// while strictly capping body size before JSON parsing.
const MAX_MCP_BODY_BYTES = 28 * 1024 * 1024

export default defineEventHandler(async (event) => {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Authorization')
  setHeader(event, 'x-content-type-options', 'nosniff')

  const method = getMethod(event)
  if (method !== 'POST') {
    setHeader(event, 'allow', 'POST')
    throw createError({
      statusCode: 405,
      statusMessage: 'Method Not Allowed. Send MCP JSON-RPC requests via HTTP POST.',
    })
  }

  const actor = await useMcpAuth(event)

  const contentType = getHeader(event, 'content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'application/json') {
    throw createError({
      statusCode: 415,
      statusMessage: 'Content-Type must be application/json.',
    })
  }

  const headerProtocol = getHeader(event, 'mcp-protocol-version')?.trim()
  if (headerProtocol && !(MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(headerProtocol)) {
    setResponseStatus(event, 400)
    setHeader(event, 'content-type', 'application/json; charset=utf-8')
    return {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32600,
        message: `Unsupported MCP-Protocol-Version '${headerProtocol}'. Supported versions: ${MCP_SUPPORTED_PROTOCOL_VERSIONS.join(', ')}.`,
      },
    }
  }

  await installBoundedRawBody(event, MAX_MCP_BODY_BYTES)

  let payload: unknown
  try {
    payload = await readBody(event)
  } catch {
    setResponseStatus(event, 400)
    setHeader(event, 'content-type', 'application/json; charset=utf-8')
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON body.' },
    }
  }

  const abortController = new AbortController()
  const onClose = () => {
    if (!event.node.res.writableEnded) abortController.abort()
  }
  event.node.res.on('close', onClose)

  try {
    const outcome = await handleMcpJsonRpc(actor, payload, {}, abortController.signal)
    const protocolVersion = outcome.negotiatedProtocolVersion ?? headerProtocol ?? MCP_DEFAULT_PROTOCOL_VERSION
    setHeader(event, 'mcp-protocol-version', protocolVersion)

    if (outcome.response === null) {
      setResponseStatus(event, 202)
      return send(event)
    }

    setHeader(event, 'content-type', 'application/json; charset=utf-8')
    return outcome.response
  } finally {
    event.node.res.off('close', onClose)
  }
})

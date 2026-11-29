import { assertMethod, defineEventHandler, getHeader, getRequestURL, getRouterParam, setHeader } from 'h3'
import { useAuth } from '../../../utils/useAuth'
import { accountRequestError } from '../../../utils/accountRequests'
import { assertRequestOrigin } from '../../../utils/requestOrigin'
import { createMcpTokenRepository } from '../../../utils/mcpTokens'

export default defineEventHandler(async event => {
  assertMethod(event, 'DELETE')
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Cookie')
  try {
    const actor = await useAuth(event)
    assertRequestOrigin(
      getHeader(event, 'origin'),
      getRequestURL(event, { xForwardedHost: false, xForwardedProto: true }).origin,
      getHeader(event, 'sec-fetch-site'),
    )
    const id = getRouterParam(event, 'id') ?? ''
    await createMcpTokenRepository().revokeForUser(actor, id)
    return { ok: true }
  } catch (error) {
    return accountRequestError(error)
  }
})

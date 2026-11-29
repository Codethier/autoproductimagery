import { assertMethod, defineEventHandler, setHeader } from 'h3'
import { useAuth } from '../../../utils/useAuth'
import { accountRequestError } from '../../../utils/accountRequests'
import { createMcpTokenRepository } from '../../../utils/mcpTokens'

export default defineEventHandler(async event => {
  assertMethod(event, 'GET')
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Cookie')
  try {
    const actor = await useAuth(event)
    const tokens = await createMcpTokenRepository().listForUser(actor)
    return { tokens }
  } catch (error) {
    return accountRequestError(error)
  }
})

import { assertMethod, defineEventHandler, setHeader, setResponseStatus } from 'h3'
import { useAuth } from '../../../utils/useAuth'
import { accountRequestError, readAccountBody } from '../../../utils/accountRequests'
import { createMcpTokenRepository } from '../../../utils/mcpTokens'

export default defineEventHandler(async event => {
  assertMethod(event, 'POST')
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Cookie')
  try {
    const actor = await useAuth(event)
    const body = await readAccountBody(event)
    const created = await createMcpTokenRepository().createForUser(actor, body)
    setResponseStatus(event, 201)
    return created
  } catch (error) {
    return accountRequestError(error)
  }
})

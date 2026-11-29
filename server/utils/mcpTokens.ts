import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm'
import { createError, getHeader, getRequestIP, getRequestURL, setHeader, type H3Event } from 'h3'
import { mcpApiTokens, organizations, users } from '../db/schema'
import { getDatabase } from './lib/db'
import { type AuthContext } from './accountSession'
import { assertRequestOrigin } from './requestOrigin'
import { DurableLoginThrottle, LoginThrottle } from './loginThrottle'
import { getCoordinationPool } from './databaseCoordination'
import {
  CreateMcpTokenSchema,
  MAX_ACTIVE_MCP_TOKENS_PER_USER,
  type CreatedMcpToken,
  type McpTokenSummary,
} from '../../schemas/mcp'

type Database = ReturnType<typeof getDatabase>

const MCP_TOKEN_PATTERN = /^bnt_[A-Za-z0-9_-]{43}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LAST_USED_TOUCH_INTERVAL_MS = 60_000

const MCP_THROTTLE_SYMBOL = Symbol.for('autoproductimagery.mcpAuthThrottle.v1')
const MCP_BLOCKED_SYMBOL = Symbol.for('autoproductimagery.mcpAuthBlocked.v1')
const processState = globalThis as typeof globalThis & {
  [MCP_THROTTLE_SYMBOL]?: LoginThrottle
  [MCP_BLOCKED_SYMBOL]?: Map<string, number>
}
export const mcpAuthThrottle = processState[MCP_THROTTLE_SYMBOL]
  ?? (processState[MCP_THROTTLE_SYMBOL] = new LoginThrottle())
const mcpBlockedIps = processState[MCP_BLOCKED_SYMBOL]
  ?? (processState[MCP_BLOCKED_SYMBOL] = new Map<string, number>())

function checkPreBlockedIp(event: H3Event): void {
  const ip = getRequestIP(event, { xForwardedFor: true }) || 'unknown'
  const blockedUntil = mcpBlockedIps.get(ip)
  if (!blockedUntil) return
  const now = Date.now()
  if (blockedUntil <= now) {
    mcpBlockedIps.delete(ip)
    return
  }
  setHeader(event, 'retry-after', Math.max(1, Math.ceil((blockedUntil - now) / 1000)))
  throw createError({ statusCode: 429, statusMessage: 'Too many authentication failures; retry later' })
}

function rememberBlockedIp(ip: string, retryAfterSeconds: number): void {
  if (mcpBlockedIps.size >= 5_000) {
    const oldest = mcpBlockedIps.keys().next().value as string | undefined
    if (oldest !== undefined) mcpBlockedIps.delete(oldest)
  }
  mcpBlockedIps.set(ip, Date.now() + retryAfterSeconds * 1000)
}

export function createMcpApiToken(): string {
  return `bnt_${randomBytes(32).toString('base64url')}`
}

export function hashMcpApiToken(token: string): string | undefined {
  if (!MCP_TOKEN_PATTERN.test(token)) return undefined
  return createHash('sha256')
    .update('autoproductimagery/mcp-token/v1\0', 'ascii')
    .update(token, 'ascii')
    .digest('hex')
}

export function displayMcpTokenPrefix(token: string): string {
  return `${token.slice(0, 10)}…`
}

export function extractBearerToken(authorization: string | undefined): string | undefined {
  if (!authorization || authorization.length > 512) return undefined
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim())
  return match?.[1]
}

function toSummary(row: typeof mcpApiTokens.$inferSelect): McpTokenSummary {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    createdAt: new Date(row.createdAt).toISOString(),
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
  }
}

export function createMcpTokenRepository(db: Database = getDatabase()) {
  async function listForUser(actor: AuthContext, now = Date.now()): Promise<McpTokenSummary[]> {
    const nowIso = new Date(now).toISOString()
    const rows = await db
      .select()
      .from(mcpApiTokens)
      .where(and(
        eq(mcpApiTokens.userId, actor.userId),
        eq(mcpApiTokens.organizationId, actor.organizationId),
        eq(mcpApiTokens.authVersion, actor.authVersion),
        isNull(mcpApiTokens.revokedAt),
        or(isNull(mcpApiTokens.expiresAt), gt(mcpApiTokens.expiresAt, nowIso)),
      ))
      .orderBy(desc(mcpApiTokens.createdAt), desc(mcpApiTokens.id))
      .limit(MAX_ACTIVE_MCP_TOKENS_PER_USER + 5)
    return rows.map(toSummary)
  }

  async function createForUser(
    actor: AuthContext,
    rawInput: unknown,
    now = Date.now(),
  ): Promise<CreatedMcpToken> {
    const parsed = CreateMcpTokenSchema.safeParse(rawInput)
    if (!parsed.success) {
      throw createError({
        statusCode: 400,
        statusMessage: parsed.error.issues[0]?.message || 'Invalid MCP token request',
      })
    }
    const token = createMcpApiToken()
    const tokenHash = hashMcpApiToken(token)!
    const tokenPrefix = displayMcpTokenPrefix(token)
    const nowIso = new Date(now).toISOString()
    const expiresAt = new Date(now + parsed.data.expiresInDays * 24 * 60 * 60 * 1000).toISOString()

    const inserted = await db.transaction(async tx => {
      const [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, actor.userId), eq(users.organizationId, actor.organizationId)))
        .for('update')
        .limit(1)
      if (!user || user.disabledAt || user.authVersion !== actor.authVersion) {
        throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
      }
      // Clean up expired or revoked tokens for this user before checking the active cap.
      await tx.delete(mcpApiTokens).where(and(
        eq(mcpApiTokens.userId, user.id),
        or(
          lt(mcpApiTokens.expiresAt, nowIso),
          sql`${mcpApiTokens.revokedAt} IS NOT NULL`,
        ),
      ))
      const active = await tx
        .select({ id: mcpApiTokens.id })
        .from(mcpApiTokens)
        .where(and(
          eq(mcpApiTokens.userId, user.id),
          eq(mcpApiTokens.authVersion, user.authVersion),
          isNull(mcpApiTokens.revokedAt),
        ))
      if (active.length >= MAX_ACTIVE_MCP_TOKENS_PER_USER) {
        throw createError({
          statusCode: 409,
          statusMessage: `At most ${MAX_ACTIVE_MCP_TOKENS_PER_USER} active MCP tokens are allowed per account. Revoke an unused token first.`,
        })
      }
      const [row] = await tx.insert(mcpApiTokens).values({
        id: randomUUID(),
        userId: user.id,
        organizationId: user.organizationId,
        name: parsed.data.name,
        tokenPrefix,
        tokenHash,
        authVersion: user.authVersion,
        expiresAt,
      }).returning()
      if (!row) throw new Error('MCP token was not created')
      return row
    })

    return { token, record: toSummary(inserted) }
  }

  async function revokeForUser(actor: AuthContext, tokenId: string): Promise<void> {
    if (!UUID_PATTERN.test(tokenId)) {
      throw createError({ statusCode: 404, statusMessage: 'MCP token not found' })
    }
    const [revoked] = await db
      .update(mcpApiTokens)
      .set({ revokedAt: sql`CURRENT_TIMESTAMP` })
      .where(and(
        eq(mcpApiTokens.id, tokenId),
        eq(mcpApiTokens.userId, actor.userId),
        eq(mcpApiTokens.organizationId, actor.organizationId),
        isNull(mcpApiTokens.revokedAt),
      ))
      .returning({ id: mcpApiTokens.id })
    if (!revoked) {
      throw createError({ statusCode: 404, statusMessage: 'MCP token not found' })
    }
  }

  async function authenticateToken(
    token: string,
    now = Date.now(),
  ): Promise<AuthContext | undefined> {
    const tokenHash = hashMcpApiToken(token)
    if (!tokenHash) return undefined
    const nowIso = new Date(now).toISOString()
    const [record] = await db
      .select({
        token: mcpApiTokens,
        user: users,
        organization: organizations,
      })
      .from(mcpApiTokens)
      .innerJoin(
        users,
        and(eq(mcpApiTokens.userId, users.id), eq(mcpApiTokens.authVersion, users.authVersion)),
      )
      .innerJoin(organizations, eq(users.organizationId, organizations.id))
      .where(and(
        eq(mcpApiTokens.tokenHash, tokenHash),
        eq(mcpApiTokens.organizationId, users.organizationId),
        isNull(mcpApiTokens.revokedAt),
        isNull(users.disabledAt),
        or(isNull(mcpApiTokens.expiresAt), gt(mcpApiTokens.expiresAt, nowIso)),
      ))
      .limit(1)
    if (!record) return undefined

    const lastUsedMs = record.token.lastUsedAt ? Date.parse(record.token.lastUsedAt) : 0
    if (!lastUsedMs || now - lastUsedMs >= LAST_USED_TOUCH_INTERVAL_MS) {
      await db
        .update(mcpApiTokens)
        .set({ lastUsedAt: nowIso })
        .where(eq(mcpApiTokens.id, record.token.id))
        .catch(() => undefined)
    }

    return {
      userId: record.user.id,
      organizationId: record.organization.id,
      username: record.user.username,
      displayName: record.user.displayName,
      role: record.user.role,
      organizationName: record.organization.name,
      isBootstrapOwner: record.user.isBootstrapOwner,
      authVersion: record.user.authVersion,
    }
  }

  return { listForUser, createForUser, revokeForUser, authenticateToken }
}

async function recordFailedMcpAuth(event: H3Event): Promise<void> {
  const ip = getRequestIP(event, { xForwardedFor: true }) || 'unknown'
  const perIpKey = `ip:${ip}`
  const local = mcpAuthThrottle.consume(ip, perIpKey)
  if (!local.allowed) {
    rememberBlockedIp(ip, local.retryAfterSeconds)
    setHeader(event, 'retry-after', local.retryAfterSeconds)
    throw createError({ statusCode: 429, statusMessage: 'Too many authentication failures; retry later' })
  }
  try {
    const durable = new DurableLoginThrottle(await getCoordinationPool(), 'mcp-auth')
    const decision = await durable.consume(ip, perIpKey)
    if (!decision.allowed) {
      rememberBlockedIp(ip, decision.retryAfterSeconds)
      setHeader(event, 'retry-after', decision.retryAfterSeconds)
      throw createError({ statusCode: 429, statusMessage: 'Too many authentication failures; retry later' })
    }
  } catch (error: any) {
    if (error?.statusCode === 429) throw error
  }
}

function rejectUnauthorized(event: H3Event, message = 'Valid Bearer MCP token required'): never {
  setHeader(event, 'www-authenticate', 'Bearer realm="banana-mcp", error="invalid_token"')
  throw createError({ statusCode: 401, statusMessage: message })
}

/**
 * Authenticates remote MCP requests strictly via Authorization: Bearer bnt_...
 * Never accepts browser cookies; enforces Origin/DNS-rebinding protection and
 * bounded failed-auth throttling.
 */
export async function useMcpAuth(
  event: H3Event,
  repository: Pick<ReturnType<typeof createMcpTokenRepository>, 'authenticateToken'> = createMcpTokenRepository(),
): Promise<AuthContext> {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Authorization')
  setHeader(event, 'x-content-type-options', 'nosniff')

  const expectedOrigin = getRequestURL(event, { xForwardedHost: false, xForwardedProto: true }).origin
  assertRequestOrigin(getHeader(event, 'origin'), expectedOrigin, getHeader(event, 'sec-fetch-site'))
  checkPreBlockedIp(event)

  const token = extractBearerToken(getHeader(event, 'authorization'))
  if (!token || !hashMcpApiToken(token)) {
    await recordFailedMcpAuth(event)
    rejectUnauthorized(event)
  }

  let context: AuthContext | undefined
  try {
    context = await repository.authenticateToken(token)
  } catch (error) {
    console.error('[mcp-auth] Failed to verify MCP token', error)
    throw createError({ statusCode: 503, statusMessage: 'MCP authentication is temporarily unavailable' })
  }

  if (!context) {
    await recordFailedMcpAuth(event)
    rejectUnauthorized(event)
  }

  return context
}

<script setup lang="ts">
import {
  CreateMcpTokenSchema,
  MCP_TOKEN_EXPIRY_DAYS,
  type CreatedMcpToken,
  type McpTokenExpiryDays,
  type McpTokenSummary,
} from '~~/schemas/mcp'
import { serverOrKeyMessage, uiMessageText, type UiMessage } from '../utils/uiMessage'

const session = useAccount()
const requestUrl = useRequestURL()
const { t, locale } = useI18n()

const tokens = ref<McpTokenSummary[]>([])
const loaded = ref(false)
const loading = ref(false)
const creating = ref(false)
const revokingId = ref<string | null>(null)
const createdToken = ref<CreatedMcpToken | null>(null)
const copiedKind = ref<'endpoint' | 'token' | 'config' | null>(null)
const failure = ref<UiMessage | null>(null)
const notice = ref<UiMessage | null>(null)

const form = reactive<{ name: string; expiresInDays: McpTokenExpiryDays }>({
  name: '',
  expiresInDays: 90,
})

const endpointUrl = computed(() => {
  const origin = import.meta.client && typeof window !== 'undefined'
    ? window.location.origin
    : requestUrl.origin
  return `${origin.replace(/\/$/, '')}/api/mcp`
})

const configSnippet = computed(() => {
  if (!createdToken.value) return ''
  return JSON.stringify({
    mcpServers: {
      banana: {
        type: 'http',
        url: endpointUrl.value,
        headers: {
          Authorization: `Bearer ${createdToken.value.token}`,
        },
      },
    },
  }, null, 2)
})

const errorMessage = computed(() => uiMessageText(failure.value, (key, params) => t(key, params ?? {})))
const noticeMessage = computed(() => uiMessageText(notice.value, (key, params) => t(key, params ?? {})))

function formatDate(value: string | null) {
  if (!value) return t('account.mcpTokens.dateUnavailable')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t('account.mcpTokens.dateUnavailable')
  return date.toLocaleString(locale.value === 'en' ? 'en-US' : locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }) + ' UTC'
}

async function copyText(kind: 'endpoint' | 'token' | 'config', value: string) {
  if (!import.meta.client || typeof navigator === 'undefined' || !navigator.clipboard) return
  try {
    await navigator.clipboard.writeText(value)
    copiedKind.value = kind
    setTimeout(() => {
      if (copiedKind.value === kind) copiedKind.value = null
    }, 2000)
  } catch {
    // Ignore clipboard rejection in restricted contexts; users can still select and copy manually.
  }
}

async function load() {
  if (loading.value) return
  loading.value = true
  failure.value = null
  const epoch = session.epoch.value
  try {
    const response = await $fetch<{ tokens: McpTokenSummary[] }>('/api/account/mcp-tokens')
    if (epoch !== session.epoch.value) return
    tokens.value = response.tokens
    loaded.value = true
  } catch (error) {
    if (epoch === session.epoch.value) {
      failure.value = serverOrKeyMessage(error, 'account.mcpTokens.loadFailed')
    }
  } finally {
    if (epoch === session.epoch.value) loading.value = false
  }
}

async function createToken() {
  if (creating.value) return
  failure.value = null
  notice.value = null
  const parsed = CreateMcpTokenSchema.safeParse({
    name: form.name,
    expiresInDays: form.expiresInDays,
  })
  if (!parsed.success) {
    failure.value = { key: 'account.mcpTokens.invalidName' }
    return
  }
  creating.value = true
  const epoch = session.epoch.value
  try {
    const created = await $fetch<CreatedMcpToken>('/api/account/mcp-tokens', {
      method: 'POST',
      body: parsed.data,
    })
    if (epoch !== session.epoch.value) return
    createdToken.value = created
    tokens.value = [created.record, ...tokens.value.filter(item => item.id !== created.record.id)]
    loaded.value = true
    form.name = ''
  } catch (error) {
    if (epoch === session.epoch.value) {
      failure.value = serverOrKeyMessage(error, 'account.mcpTokens.createFailed')
    }
  } finally {
    if (epoch === session.epoch.value) creating.value = false
  }
}

async function revokeToken(id: string) {
  if (revokingId.value) return
  failure.value = null
  notice.value = null
  revokingId.value = id
  const epoch = session.epoch.value
  try {
    await $fetch(`/api/account/mcp-tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    if (epoch !== session.epoch.value) return
    tokens.value = tokens.value.filter(item => item.id !== id)
    if (createdToken.value?.record.id === id) createdToken.value = null
    notice.value = { key: 'account.mcpTokens.revoked' }
  } catch (error) {
    if (epoch === session.epoch.value) {
      failure.value = serverOrKeyMessage(error, 'account.mcpTokens.revokeFailed')
    }
  } finally {
    if (epoch === session.epoch.value) revokingId.value = null
  }
}

watch(() => session.identity.value, (next, prev) => {
  if (next === prev) return
  tokens.value = []
  loaded.value = false
  createdToken.value = null
  failure.value = null
  notice.value = null
  if (next) void load()
})

onServerPrefetch(() => load())
onMounted(() => {
  if (!loaded.value) void load()
})
onBeforeUnmount(() => {
  createdToken.value = null
})
</script>

<template>
  <section class="account-mcp-tokens" :aria-label="t('account.mcpTokens.title')">
    <div class="mcp-heading">
      <div>
        <h2>{{ t('account.mcpTokens.title') }}</h2>
        <p>{{ t('account.mcpTokens.subtitle') }}</p>
      </div>
      <button
        class="workspace-button secondary"
        type="button"
        :disabled="loading || creating || Boolean(revokingId)"
        @click="load()"
      >
        <UIcon name="i-lucide-refresh-cw" />
        {{ t('account.mcpTokens.refresh') }}
      </button>
    </div>

    <div class="mcp-endpoint-box">
      <div class="mcp-endpoint-meta">
        <span>{{ t('account.mcpTokens.endpointLabel') }}</span>
        <code>{{ endpointUrl }}</code>
      </div>
      <button class="workspace-button secondary" type="button" @click="copyText('endpoint', endpointUrl)">
        <UIcon :name="copiedKind === 'endpoint' ? 'i-lucide-check' : 'i-lucide-copy'" />
        {{ copiedKind === 'endpoint' ? t('account.mcpTokens.copied') : t('account.mcpTokens.copyEndpoint') }}
      </button>
    </div>

    <div v-if="createdToken" class="mcp-created-secret" role="status">
      <div class="mcp-created-head">
        <div>
          <h3>{{ t('account.mcpTokens.createdTitle') }}</h3>
          <p>{{ t('account.mcpTokens.createdWarning') }}</p>
        </div>
        <button class="workspace-button secondary" type="button" @click="createdToken = null">
          {{ t('account.mcpTokens.dismissSecret') }}
        </button>
      </div>
      <div class="mcp-secret-row">
        <code class="mcp-secret-value">{{ createdToken.token }}</code>
        <button class="workspace-button" type="button" @click="copyText('token', createdToken.token)">
          <UIcon :name="copiedKind === 'token' ? 'i-lucide-check' : 'i-lucide-copy'" />
          {{ copiedKind === 'token' ? t('account.mcpTokens.copied') : t('account.mcpTokens.copyToken') }}
        </button>
      </div>
      <div class="mcp-config-block">
        <div class="mcp-config-head">
          <span>{{ t('account.mcpTokens.configTitle') }}</span>
          <button class="workspace-button secondary" type="button" @click="copyText('config', configSnippet)">
            <UIcon :name="copiedKind === 'config' ? 'i-lucide-check' : 'i-lucide-copy'" />
            {{ copiedKind === 'config' ? t('account.mcpTokens.copied') : t('account.mcpTokens.copyConfig') }}
          </button>
        </div>
        <pre><code>{{ configSnippet }}</code></pre>
      </div>
    </div>

    <form class="mcp-create-form" @submit.prevent="createToken">
      <h3>{{ t('account.mcpTokens.createTitle') }}</h3>
      <p>{{ t('account.mcpTokens.createHelp') }}</p>
      <div class="mcp-form-fields">
        <label class="workspace-field">
          {{ t('account.mcpTokens.nameLabel') }}
          <input
            v-model="form.name"
            type="text"
            autocomplete="off"
            required
            maxlength="80"
            :placeholder="t('account.mcpTokens.namePlaceholder')"
            :disabled="creating"
          />
        </label>
        <label class="workspace-field">
          {{ t('account.mcpTokens.expiryLabel') }}
          <select v-model.number="form.expiresInDays" :disabled="creating">
            <option v-for="days in MCP_TOKEN_EXPIRY_DAYS" :key="days" :value="days">
              {{ t('account.mcpTokens.expiryDays', { days }) }}
            </option>
          </select>
        </label>
      </div>
      <div class="workspace-form-actions">
        <button class="workspace-button" type="submit" :disabled="creating">
          {{ creating ? t('account.mcpTokens.creating') : t('account.mcpTokens.createSubmit') }}
        </button>
      </div>
    </form>

    <p v-if="errorMessage" class="workspace-inline-error" role="alert">{{ errorMessage }}</p>
    <p v-if="noticeMessage" class="mcp-notice" role="status">{{ noticeMessage }}</p>

    <p v-if="!loaded && loading" class="mcp-info" role="status">{{ t('account.mcpTokens.loading') }}</p>
    <p v-else-if="loaded && !tokens.length" class="mcp-empty">
      {{ t('account.mcpTokens.empty') }}
      <span>{{ t('account.mcpTokens.emptyHint') }}</span>
    </p>
    <ol v-if="tokens.length" class="mcp-token-list">
      <li v-for="item in tokens" :key="item.id">
        <div class="mcp-token-meta">
          <strong>{{ item.name }}</strong>
          <div class="mcp-token-sub">
            <span class="mcp-prefix">{{ t('account.mcpTokens.prefixLabel') }}: <code>{{ item.tokenPrefix }}</code></span>
            <span>{{ t('account.mcpTokens.createdAt', { date: formatDate(item.createdAt) }) }}</span>
            <span v-if="item.expiresAt">{{ t('account.mcpTokens.expiresAt', { date: formatDate(item.expiresAt) }) }}</span>
            <span>{{ item.lastUsedAt ? t('account.mcpTokens.lastUsed', { date: formatDate(item.lastUsedAt) }) : t('account.mcpTokens.neverUsed') }}</span>
          </div>
        </div>
        <button
          class="workspace-button secondary"
          type="button"
          :disabled="revokingId === item.id"
          @click="revokeToken(item.id)"
        >
          {{ revokingId === item.id ? t('account.mcpTokens.revoking') : t('account.mcpTokens.revoke') }}
        </button>
      </li>
    </ol>

    <p class="mcp-footnote">{{ t('account.mcpTokens.footnote') }}</p>
  </section>
</template>

<style scoped>
.account-mcp-tokens {
  padding: 22px;
  border: 1px solid var(--workspace-border);
  border-radius: 14px;
  background: var(--workspace-surface);
}
.mcp-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}
.mcp-heading h2 {
  font-size: 15px;
  font-weight: 550;
}
.mcp-heading p,
.mcp-create-form > p,
.mcp-info,
.mcp-footnote {
  font-size: 11px;
  line-height: 1.7;
  color: var(--workspace-muted);
}
.mcp-heading p {
  margin-top: 7px;
  max-width: 640px;
}
.mcp-heading button {
  flex-shrink: 0;
  font-size: 11px;
}
.mcp-endpoint-box {
  margin-top: 20px;
  padding: 14px 16px;
  border: 1px solid var(--workspace-border);
  border-radius: 11px;
  background: var(--workspace-bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.mcp-endpoint-meta span {
  display: block;
  font-size: 10px;
  color: var(--workspace-muted);
  margin-bottom: 4px;
}
.mcp-endpoint-meta code {
  font-size: 12px;
  color: #edcba5;
  word-break: break-all;
}
.mcp-created-secret {
  margin-top: 20px;
  padding: 18px;
  border: 1px solid rgba(237, 203, 165, 0.45);
  border-radius: 11px;
  background: rgba(237, 203, 165, 0.06);
}
.mcp-created-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
}
.mcp-created-head h3 {
  font-size: 13px;
  font-weight: 550;
  color: #edcba5;
}
.mcp-created-head p {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--workspace-muted);
}
.mcp-secret-row {
  margin-top: 14px;
  display: flex;
  align-items: center;
  gap: 10px;
}
.mcp-secret-value {
  flex: 1;
  padding: 10px 12px;
  border: 1px solid var(--workspace-border);
  border-radius: 8px;
  background: var(--workspace-bg);
  font-size: 12px;
  word-break: break-all;
  color: var(--workspace-text);
}
.mcp-config-block {
  margin-top: 16px;
}
.mcp-config-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  font-size: 11px;
  color: var(--workspace-muted);
}
.mcp-config-block pre {
  margin: 0;
  padding: 12px;
  border: 1px solid var(--workspace-border);
  border-radius: 8px;
  background: var(--workspace-bg);
  font-size: 11px;
  line-height: 1.5;
  overflow-x: auto;
  color: var(--workspace-text);
}
.mcp-create-form {
  margin-top: 22px;
  padding: 20px;
  border: 1px solid var(--workspace-border);
  border-radius: 11px;
  background: var(--workspace-bg);
}
.mcp-create-form h3 {
  font-size: 13px;
  font-weight: 550;
}
.mcp-create-form > p {
  margin-top: 8px;
  max-width: 650px;
}
.mcp-form-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 160px;
  gap: 16px;
  margin-top: 18px;
}
.mcp-token-list {
  list-style: none;
  margin-top: 22px;
  padding: 0;
}
.mcp-token-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 16px 0;
  border-bottom: 1px solid var(--workspace-border);
}
.mcp-token-list li:first-child {
  border-top: 1px solid var(--workspace-border);
}
.mcp-token-meta strong {
  display: block;
  font-size: 13px;
  font-weight: 550;
}
.mcp-token-sub {
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: 11px;
  color: var(--workspace-muted);
}
.mcp-prefix code {
  color: #edcba5;
  font-size: 11px;
}
.mcp-empty {
  font-size: 12px;
  margin-top: 22px;
}
.mcp-empty span {
  display: block;
  font-size: 11px;
  line-height: 1.7;
  color: var(--workspace-muted);
  margin-top: 6px;
}
.mcp-info,
.mcp-notice {
  margin-top: 16px;
}
.mcp-notice {
  font-size: 12px;
  color: #c1d3b0;
}
.workspace-inline-error {
  margin-top: 16px;
}
.mcp-footnote {
  margin-top: 20px;
  font-size: 10px;
}
@media (max-width: 650px) {
  .account-mcp-tokens {
    padding: 18px;
  }
  .mcp-heading,
  .mcp-endpoint-box,
  .mcp-created-head,
  .mcp-secret-row,
  .mcp-token-list li {
    flex-direction: column;
    align-items: flex-start;
  }
  .mcp-form-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

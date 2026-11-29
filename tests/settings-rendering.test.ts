import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'
import { renderToString } from '@vue/server-renderer'
import { createRenderer, createSSRApp, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { IMAGE_MODEL_PROFILES, createDefaultSettings } from '../schemas/image-generation.ts'
import { localeMessages } from './i18n-test-helpers.ts'

const root = new URL('../', import.meta.url)
const settingsDirectory = new URL('app/components/generation-settings/', root)

// Compile the actual settings templates, including their explicit child imports.
// These components use Nuxt's Vue and i18n auto-imports but no Nuxt services.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('~~/')) {
      return nextResolve(new URL(`${specifier.slice(3)}.ts`, root).href, context)
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.startsWith(settingsDirectory.href) && url.endsWith('.vue')) {
      const filename = fileURLToPath(url)
      const { descriptor } = parse(readFileSync(filename, 'utf8'), { filename })
      const compiled = compileScript(descriptor, { id: filename, inlineTemplate: true })
      return {
        format: 'module',
        shortCircuit: true,
        source: stripTypeScriptTypes(`import { computed, ref, watch } from 'vue';\nimport { useI18n } from 'vue-i18n';\n${compiled.content}`),
      }
    }
    return nextLoad(url, context)
  },
})

async function renderSettings(profile: typeof IMAGE_MODEL_PROFILES[keyof typeof IMAGE_MODEL_PROFILES], locale: 'en' | 'hu' = 'en') {
  const { default: component } = await import(new URL(`${profile.settingsComponent}.vue`, settingsDirectory).href)
  const warnings: string[] = []
  const app = createSSRApp({ render: () => h(component, { modelValue: createDefaultSettings(profile.id) }) })
  app.use(createI18n({ legacy: false, locale, fallbackLocale: 'en', messages: { en: localeMessages('en'), hu: localeMessages('hu') } as any }))
  // Nuxt UI registers this globally; keep app-owned children unstubbed.
  app.component('UCheckbox', { props: ['label'], setup: (props: any) => () => h('label', [h('input', { type: 'checkbox' }), props.label]) })
  app.config.warnHandler = message => warnings.push(message)
  const html = await renderToString(app)
  assert.deepEqual(warnings, [], `${profile.id}: settings must render without Vue warnings`)
  assert.doesNotMatch(html, /models\.(settings|text)/, `${profile.id}: no raw message keys`)
  return html
}

test('every model renders settings on the server without unresolved child components', async () => {
  for (const profile of Object.values(IMAGE_MODEL_PROFILES)) {
    const html = await renderSettings(profile)
    assert.match(html, /class="setting-input"|This model chooses the output dimensions and format/, `${profile.id}: expected visible controls or the model-default explanation`)
    if (profile.provider === 'google') {
      assert.match(html, /Aspect ratio/, `${profile.id}: shared Gemini controls must render on initial load`)
    }
    if (profile.settingsComponent === 'OpenAiGptImage25Settings' || profile.settingsComponent === 'OpenAiGptImage2Settings') {
      assert.match(html, /Custom size/)
      assert.match(html, /Number of images/)
      assert.match(html, /type="range"/)
      assert.match(html, /9:16/)
      assert.match(html, /720×1280/)
      assert.match(html, /1440×2560/)
      assert.match(html, /1728×3072/)
      assert.match(html, /2160×3840/)
    }
    if (profile.id === 'google/gemini-3.1-flash-image') {
      assert.match(html, /type="range"/)
      assert.match(html, />512<\/button>/)
      assert.match(html, />4K<\/button>/)
      assert.doesNotMatch(html, />3K<\/button>/, 'Gemini 3.1 Flash must not expose an unsupported 3K tier')
    }
    if (profile.id === 'google/gemini-3-pro-image') {
      assert.match(html, /type="range"/)
      assert.match(html, />1K<\/button>/)
      assert.match(html, />4K<\/button>/)
      assert.doesNotMatch(html, />512<\/button>|>3K<\/button>/, 'Gemini 3 Pro exposes only 1K, 2K, 4K')
    }
  }
})

test('settings render Hungarian labels, options and catalog prose when the locale is hu', async () => {
  for (const profile of Object.values(IMAGE_MODEL_PROFILES)) {
    const html = await renderSettings(profile, 'hu')
    assert.match(html, /class="setting-input"|Ez a modell maga választja meg a kimenet méreteit/, `${profile.id}: expected visible controls or the model-default explanation`)
    if (profile.provider === 'google') {
      assert.match(html, /Képarány/, `${profile.id}: shared Gemini controls are translated`)
      assert.match(html, /Mintavételi beállítások/)
      assert.doesNotMatch(html, />Aspect ratio<|Sampling controls/)
    }
    if (profile.settingsComponent === 'OpenAiGptImage25Settings' || profile.settingsComponent === 'OpenAiGptImage2Settings') {
      assert.match(html, /Egyéni méret/)
      assert.match(html, /Preset képarány/)
      assert.match(html, /Felbontás preset/)
      assert.match(html, /Képek száma/)
      if (profile.settingsComponent === 'OpenAiGptImage25Settings') {
        assert.match(html, /<option value="transparent"[^>]*>Átlátszó<\/option>/, 'option labels translate while values stay unchanged')
      }
      assert.doesNotMatch(html, /Custom size|Number of images|Preset aspect ratio/)
    }
  }
  const flux = await renderSettings(IMAGE_MODEL_PROFILES['bfl/flux-pro-1.1-ultra'], 'hu')
  assert.match(flux, /Referencia hatása/, 'catalog control labels from the schema are translated')
  assert.match(flux, /Mennyire erősen irányítja a feltöltött kép/, 'schema control help is translated')
  assert.match(flux, /Modell alapértéke/)
  assert.doesNotMatch(flux, /Reference influence|How strongly/)
  const muse = await renderSettings(IMAGE_MODEL_PROFILES['meta/muse-image-1.0'], 'hu')
  assert.match(muse, /Ez a modell maga választja meg a kimenet méreteit és formátumát/)
})

type TestNode = {
  tag: string
  props: Record<string, any>
  children: TestNode[]
  text?: string
  parent?: TestNode | null
  options?: unknown[]
  addEventListener?: (...args: unknown[]) => void
  removeEventListener?: (...args: unknown[]) => void
}

function createMemoryMount() {
  const { createApp } = createRenderer<TestNode, TestNode>({
    patchProp(el, key, _prev, next) {
      el.props[key] = next
    },
    insert(child, parent, anchor) {
      if (child.parent) {
        const old = child.parent.children.indexOf(child)
        if (old >= 0) child.parent.children.splice(old, 1)
      }
      child.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index >= 0) parent.children.splice(index, 0, child)
      else parent.children.push(child)
    },
    remove(child) {
      if (!child.parent) return
      const index = child.parent.children.indexOf(child)
      if (index >= 0) child.parent.children.splice(index, 1)
      child.parent = null
    },
    createElement: tag => ({
      tag,
      props: {},
      children: [],
      parent: null,
      options: [],
      addEventListener() {},
      removeEventListener() {},
    }),
    createText: text => ({ tag: '#text', props: {}, children: [], text, parent: null }),
    createComment: () => ({ tag: '#comment', props: {}, children: [], parent: null }),
    setText(node, text) { node.text = text },
    setElementText(node, text) { node.children = [{ tag: '#text', props: {}, children: [], text, parent: node }] },
    parentNode: node => node.parent ?? null,
    nextSibling(node) {
      const siblings = node.parent?.children
      if (!siblings) return null
      const index = siblings.indexOf(node)
      return index >= 0 ? siblings[index + 1] ?? null : null
    },
  })
  return createApp
}

function collectNodes(root: TestNode, predicate: (node: TestNode) => boolean, out: TestNode[] = []): TestNode[] {
  if (predicate(root)) out.push(root)
  for (const child of root.children) collectNodes(child, predicate, out)
  return out
}

function textContent(node: TestNode): string {
  if (node.tag === '#text') return node.text ?? ''
  return node.children.map(textContent).join('')
}

test('OpenAI GPT Image 2.5 custom size slider and presets emit valid 9:16 1K–4K dimensions and adapt on ratio switch', async () => {
  const { default: OpenAiSettings } = await import(new URL('OpenAiGptImage25Settings.vue', settingsDirectory).href)
  const settings = ref(createDefaultSettings('openai/gpt-image-2.5-sunburst'))
  const createApp = createMemoryMount()
  const container: TestNode = { tag: 'root', props: {}, children: [] }
  const app = createApp({
    render: () => h(OpenAiSettings, {
      modelValue: settings.value,
      'onUpdate:modelValue': (next: any) => { settings.value = next },
    }),
  })
  app.use(createI18n({ legacy: false, locale: 'hu', fallbackLocale: 'en', messages: { en: localeMessages('en'), hu: localeMessages('hu') } as any }))
  app.mount(container)
  await nextTick()

  const slider = () => collectNodes(container, n => n.tag === 'input' && n.props.type === 'range')[0]!
  const buttonWith = (label: string) => collectNodes(container, n => n.tag === 'button' && textContent(n).includes(label))[0]!
  const manualInput = () => collectNodes(container, n => n.tag === 'input' && n.props.class === 'setting-input')[0]!

  assert.equal((settings.value as any).size, undefined)
  assert.equal(slider().props.value, 0)

  // Move slider 1 -> 2 -> 3 -> 4 -> 0 using default 9:16 ratio.
  slider().props.onInput({ target: { value: '1' } })
  await nextTick()
  assert.equal((settings.value as any).size, '720x1280')

  slider().props.onInput({ target: { value: '2' } })
  await nextTick()
  assert.equal((settings.value as any).size, '1440x2560')

  slider().props.onInput({ target: { value: '3' } })
  await nextTick()
  assert.equal((settings.value as any).size, '1728x3072')

  slider().props.onInput({ target: { value: '4' } })
  await nextTick()
  assert.equal((settings.value as any).size, '2160x3840')

  // Switching aspect ratio while 4K is active keeps 4K at the new ratio.
  buttonWith('1:1').props.onClick()
  await nextTick()
  assert.equal((settings.value as any).size, '2880x2880')

  buttonWith('9:16').props.onClick()
  await nextTick()
  assert.equal((settings.value as any).size, '2160x3840')

  // Clicking Default clears back to model default.
  buttonWith('Alapérték').props.onClick()
  await nextTick()
  assert.equal((settings.value as any).size, undefined)

  // Typing an invalid size renders the validation error; valid custom size clears it.
  manualInput().props.onInput({ target: { value: '999x999' } })
  await nextTick()
  assert.ok(collectNodes(container, n => n.props.class === 'setting-error').length > 0)

  manualInput().props.onInput({ target: { value: '1024x1536' } })
  await nextTick()
  assert.equal(collectNodes(container, n => n.props.class === 'setting-error').length, 0)
  assert.equal((settings.value as any).size, '1024x1536')

  app.unmount()
})

test('Gemini 3.1 Flash resolution slider updates only its documented tiers', async () => {
  const { default: GeminiSettings } = await import(new URL('Gemini31FlashImageSettings.vue', settingsDirectory).href)
  const settings = ref(createDefaultSettings('google/gemini-3.1-flash-image'))
  const createApp = createMemoryMount()
  const container: TestNode = { tag: 'root', props: {}, children: [] }
  const app = createApp({
    render: () => h(GeminiSettings, {
      modelValue: settings.value,
      'onUpdate:modelValue': (next: any) => { settings.value = next },
    }),
  })
  app.use(createI18n({ legacy: false, locale: 'hu', fallbackLocale: 'en', messages: { en: localeMessages('en'), hu: localeMessages('hu') } as any }))
  app.component('UCheckbox', { props: ['label'], setup: (props: any) => () => h('label', [h('input', { type: 'checkbox' }), props.label]) })
  app.mount(container)
  await nextTick()

  const slider = () => collectNodes(container, n => n.tag === 'input' && n.props.type === 'range')[0]!
  assert.equal((settings.value as any).imageSize, '1K')
  assert.equal(slider().props.value, 1)

  slider().props.onInput({ target: { value: '3' } })
  await nextTick()
  assert.equal((settings.value as any).imageSize, '4K')

  const btn2k = collectNodes(container, n => n.tag === 'button' && textContent(n).trim() === '2K')[0]!
  btn2k.props.onClick()
  await nextTick()
  assert.equal((settings.value as any).imageSize, '2K')

  app.unmount()
})

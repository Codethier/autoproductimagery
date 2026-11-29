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
import { RESOLUTION_TIERS } from '../schemas/image-resolution-presets.ts'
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

test('every model renders uniform Aspect Ratio, Quality, and 1K–4K primary controls matching its exact capabilities', async () => {
  for (const profile of Object.values(IMAGE_MODEL_PROFILES)) {
    const html = await renderSettings(profile)
    const pc = profile.primaryControls
    assert.match(html, /class="primary-controls-card"/, `${profile.id}: uniform primary controls card`)
    assert.match(html, /aria-label="Aspect ratio"/, `${profile.id}: uniform aspect ratio dropdown`)
    assert.match(html, /aria-label="Quality"/, `${profile.id}: uniform quality dropdown`)
    assert.match(html, /type="range"/, `${profile.id}: uniform resolution slider`)

    // Every model renders all 4 uniform 1K–4K buttons, marking unsupported ones disabled.
    for (const tier of RESOLUTION_TIERS) {
      const supported = pc.supportedResolutionTiers.includes(tier)
      const pattern = new RegExp(`data-tier="${tier}"[^>]*data-supported="${supported ? 'true' : 'false'}"`)
      assert.match(html, pattern, `${profile.id}: tier ${tier} supported=${supported}`)
      if (!supported) {
        assert.match(html, new RegExp(`data-tier="${tier}"[^>]*disabled`), `${profile.id}: unsupported ${tier} must be disabled`)
      }
    }

    // Quality dropdown enabled iff profile declares quality options.
    const qualitySelect = html.match(/<select[^>]*aria-label="Quality"[^>]*>/)?.[0] ?? ''
    assert.equal(qualitySelect.includes('disabled'), pc.qualityOptions.length === 0, `${profile.id}: quality disabled state`)

    // Aspect ratio dropdown enabled iff supported.
    const aspectSelect = html.match(/<select[^>]*aria-label="Aspect ratio"[^>]*>/)?.[0] ?? ''
    assert.equal(aspectSelect.includes('disabled'), pc.aspectRatioMode === 'unsupported', `${profile.id}: aspect disabled state`)

    if (profile.settingsComponent === 'OpenAiGptImage25Settings' || profile.settingsComponent === 'OpenAiGptImage2Settings') {
      assert.match(html, /9:16 · 1K · 720 × 1280 px/)
      assert.match(html, /Number of images/)
      assert.match(html, /720×1280/)
      assert.match(html, /1440×2560/)
      assert.match(html, /1728×3072/)
      assert.match(html, /2160×3840/)
      assert.match(html, /Advanced settings/)
    }
    if (profile.id === 'google/gemini-3.1-flash-image') {
      assert.match(html, /data-tier="512" data-supported="true"/)
      assert.match(html, /data-tier="3K" data-supported="false" disabled/)
      assert.match(html, /data-tier="4K" data-supported="true"/)
    }
    if (profile.id === 'google/gemini-3-pro-image') {
      assert.doesNotMatch(html, /data-tier="512"/)
      assert.match(html, /data-tier="3K" data-supported="false" disabled/)
    }
    if (profile.id === 'meta/muse-image-1.0') {
      assert.match(html, /This model chooses the output dimensions and format/)
      assert.doesNotMatch(html, /class="model-advanced-settings"/)
    }
  }
})

test('settings render Hungarian labels, options and catalog prose when the locale is hu', async () => {
  for (const profile of Object.values(IMAGE_MODEL_PROFILES)) {
    const html = await renderSettings(profile, 'hu')
    assert.match(html, /Képarány/, `${profile.id}: Hungarian Aspect ratio label`)
    assert.match(html, /Minőség/, `${profile.id}: Hungarian Quality label`)
    assert.match(html, /Felbontás/, `${profile.id}: Hungarian Resolution label`)
    assert.doesNotMatch(html, />Aspect ratio<|>Quality<|>Resolution<|>Advanced settings</, `${profile.id}: no untranslated primary headings`)
    if (profile.provider === 'google') {
      assert.match(html, /Mintavételi beállítások/)
      assert.match(html, /Speciális beállítások/)
      assert.doesNotMatch(html, /Sampling controls/)
    }
    if (profile.settingsComponent === 'OpenAiGptImage25Settings' || profile.settingsComponent === 'OpenAiGptImage2Settings') {
      assert.match(html, /Gyakori képarányok/)
      assert.match(html, /Egyéni \(Sz×M\)/)
      assert.match(html, /Speciális beállítások/)
      assert.match(html, /Képek száma/)
      if (profile.settingsComponent === 'OpenAiGptImage25Settings') {
        assert.match(html, /<option value="transparent"[^>]*>Átlátszó<\/option>/, 'option labels translate while values stay unchanged')
      }
      assert.doesNotMatch(html, /Common aspect ratios|Number of images|Advanced settings/)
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

async function mountModelSettings(modelId: keyof typeof IMAGE_MODEL_PROFILES, locale: 'en' | 'hu' = 'hu') {
  const profile = IMAGE_MODEL_PROFILES[modelId]
  const { default: Component } = await import(new URL(`${profile.settingsComponent}.vue`, settingsDirectory).href)
  const settings = ref(createDefaultSettings(modelId))
  const createApp = createMemoryMount()
  const container: TestNode = { tag: 'root', props: {}, children: [] }
  const app = createApp({
    render: () => h(Component, {
      modelValue: settings.value,
      'onUpdate:modelValue': (next: any) => { settings.value = next },
    }),
  })
  app.use(createI18n({ legacy: false, locale, fallbackLocale: 'en', messages: { en: localeMessages('en'), hu: localeMessages('hu') } as any }))
  app.component('UCheckbox', { props: ['label'], setup: (props: any) => () => h('label', [h('input', { type: 'checkbox' }), props.label]) })
  app.mount(container)
  await nextTick()
  return { app, container, settings }
}

test('OpenAI GPT Image 2.5 starts at 9:16 1K, supports 1K–4K + quality + aspect dropdown + custom WxH', async () => {
  const { app, container, settings } = await mountModelSettings('openai/gpt-image-2.5-sunburst')
  const slider = () => collectNodes(container, n => n.tag === 'input' && n.props.type === 'range')[0]!
  const aspectSelect = () => collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Képarány')[0]!
  const qualitySelect = () => collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Minőség')[0]!
  const tierButton = (tier: string) => collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === tier)[0]!
  const manualInput = () => collectNodes(container, n => n.tag === 'input' && n.props.class === 'setting-input')[0]!

  assert.equal((settings.value as any).size, '720x1280')
  assert.equal(aspectSelect().props.value, '9:16')
  assert.equal(slider().props.value, 1)

  // Move slider 1 -> 2 -> 3 -> 4 using default 9:16 ratio.
  slider().props.onInput({ target: { value: '2' } })
  await nextTick()
  assert.equal((settings.value as any).size, '1440x2560')

  slider().props.onInput({ target: { value: '3' } })
  await nextTick()
  assert.equal((settings.value as any).size, '1728x3072')

  slider().props.onInput({ target: { value: '4' } })
  await nextTick()
  assert.equal((settings.value as any).size, '2160x3840')

  // Switching aspect ratio dropdown while 4K is active keeps 4K at the new ratio.
  aspectSelect().props.onChange({ target: { value: '1:1' } })
  await nextTick()
  assert.equal((settings.value as any).size, '2880x2880')

  aspectSelect().props.onChange({ target: { value: '9:16' } })
  await nextTick()
  assert.equal((settings.value as any).size, '2160x3840')

  // Quality dropdown updates quality independently of resolution.
  qualitySelect().props.onChange({ target: { value: 'max' } })
  await nextTick()
  assert.equal((settings.value as any).quality, 'max')
  assert.equal((settings.value as any).size, '2160x3840')

  // Clicking Default clears back to model default.
  tierButton('auto').props.onClick()
  await nextTick()
  assert.equal((settings.value as any).size, undefined)

  // Choosing Custom reveals the inline WIDTHxHEIGHT input and validates constraints.
  aspectSelect().props.onChange({ target: { value: '__custom__' } })
  await nextTick()
  manualInput().props.onInput({ target: { value: '999x999' } })
  await nextTick()
  assert.ok(collectNodes(container, n => n.props.class === 'setting-error').length > 0)

  manualInput().props.onInput({ target: { value: '1024x1536' } })
  await nextTick()
  assert.equal(collectNodes(container, n => n.props.class === 'setting-error').length, 0)
  assert.equal((settings.value as any).size, '1024x1536')

  app.unmount()
})

test('Gemini 3.1 Flash defaults to 9:16, disables unsupported 3K and quality, and updates valid tiers', async () => {
  const { app, container, settings } = await mountModelSettings('google/gemini-3.1-flash-image')
  const slider = () => collectNodes(container, n => n.tag === 'input' && n.props.type === 'range')[0]!
  const qualitySelect = () => collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Minőség')[0]!
  const tierButton = (tier: string) => collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === tier)[0]!

  assert.equal((settings.value as any).aspectRatio, '9:16')
  assert.equal((settings.value as any).imageSize, '1K')
  assert.equal(qualitySelect().props.disabled, true)
  assert.equal(tierButton('3K').props.disabled, true)
  assert.equal(tierButton('3K').props['data-supported'], 'false')

  // Clicking disabled 3K button must never mutate imageSize.
  tierButton('3K').props.onClick()
  await nextTick()
  assert.equal((settings.value as any).imageSize, '1K')

  // Slider skips unsupported 3K and jumps directly to 4K at max step 3.
  slider().props.onInput({ target: { value: '3' } })
  await nextTick()
  assert.equal((settings.value as any).imageSize, '4K')

  tierButton('2K').props.onClick()
  await nextTick()
  assert.equal((settings.value as any).imageSize, '2K')

  app.unmount()
})

test('OpenAI Legacy, Seedream, FLUX.2, and Grok 2.0 disable only their exact unsupported controls', async () => {
  // OpenAI GPT Image 1.5: 9:16 disabled, 2:3 -> 1024x1536, 2K–4K disabled, quality active.
  {
    const { app, container, settings } = await mountModelSettings('openai/gpt-image-1.5')
    const aspectSelect = collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Képarány')[0]!
    const qualitySelect = collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Minőség')[0]!
    assert.equal(qualitySelect.props.disabled, false)
    aspectSelect.props.onChange({ target: { value: '9:16' } })
    await nextTick()
    assert.equal((settings.value as any).size, undefined, 'unsupported 9:16 must be ignored')
    aspectSelect.props.onChange({ target: { value: '2:3' } })
    await nextTick()
    assert.equal((settings.value as any).size, '1024x1536')
    for (const tier of ['2K', '3K', '4K']) {
      const btn = collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === tier)[0]!
      assert.equal(btn.props.disabled, true)
    }
    app.unmount()
  }

  // Seedream 5.0 Lite: aspect + quality disabled, 1K disabled, 2K/3K/4K selectable.
  {
    const { app, container, settings } = await mountModelSettings('bytedance/seedream-5.0-lite')
    const aspectSelect = collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Képarány')[0]!
    const qualitySelect = collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Minőség')[0]!
    assert.equal(aspectSelect.props.disabled, true)
    assert.equal(qualitySelect.props.disabled, true)
    const btn1k = collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === '1K')[0]!
    const btn3k = collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === '3K')[0]!
    assert.equal(btn1k.props.disabled, true)
    btn1k.props.onClick()
    await nextTick()
    assert.equal((settings.value as any).resolution, '2K')
    btn3k.props.onClick()
    await nextTick()
    assert.equal((settings.value as any).resolution, '3K')
    app.unmount()
  }

  // FLUX.2 Pro: 1:1 allows 1K & 2K, 2:3 allows only 1K (disables 2K).
  {
    const { app, container, settings } = await mountModelSettings('bfl/flux-2-pro')
    const aspectSelect = collectNodes(container, n => n.tag === 'select' && n.props['aria-label'] === 'Képarány')[0]!
    const btn2k = () => collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === '2K')[0]!
    aspectSelect.props.onChange({ target: { value: '1:1' } })
    await nextTick()
    assert.equal((settings.value as any).size, '1024x1024')
    assert.equal(btn2k().props.disabled, false)
    btn2k().props.onClick()
    await nextTick()
    assert.equal((settings.value as any).size, '2048x2048')
    aspectSelect.props.onChange({ target: { value: '2:3' } })
    await nextTick()
    assert.equal((settings.value as any).size, '1024x1536')
    assert.equal(btn2k().props.disabled, true)
    app.unmount()
  }

  // Grok 2.0: 9:16 default, 1K/2K active (normalized lowercase), 3K/4K disabled.
  {
    const { app, container, settings } = await mountModelSettings('spacexai/grok-imagine-image-2.0')
    assert.equal((settings.value as any).aspectRatio, '9:16')
    assert.equal((settings.value as any).resolution, '1k')
    const btn2k = collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === '2K')[0]!
    const btn4k = collectNodes(container, n => n.tag === 'button' && n.props['data-tier'] === '4K')[0]!
    assert.equal(btn4k.props.disabled, true)
    btn2k.props.onClick()
    await nextTick()
    assert.equal((settings.value as any).resolution, '2k')
    assert.equal(textContent(btn2k).includes('2K'), true)
    app.unmount()
  }
})

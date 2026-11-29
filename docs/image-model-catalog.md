# Image model catalog audit

Checked September 9, 2026 against the [live Gateway catalog](https://ai-gateway.vercel.sh/v1/models), Gateway model pages, and official provider/AI SDK documentation. All providers are in scope. Eligibility requires text prompts plus uploaded image inputs and raster image output through the AI SDK/Gateway integration.

The catalog contained 38 image-output entries: 27 selectable profiles, one Gemini preview alias resolved to its existing GA profile, and 10 exclusions below. Catalog `architecture.input_modalities` is incomplete for native image models: it labels several documented editing models as text-input-only. Check the editing route and provider options before deciding eligibility.

## Selectable profiles

Reference limits below count the product image plus shared references **per generation job**. Each selected product creates a separate job. Native image models newly added here accept PNG/JPEG references in this app. OpenAI also accepts WebP; Gemini additionally accepts HEIC.

| Gateway model ID | References per job | Settings and input route |
| --- | ---: | --- |
| `google/gemini-3.1-flash-image` | 14 | Existing Gemini language-image route; 512/1K/2K/4K |
| `google/gemini-3-pro-image` | 14 | Existing Gemini route; 1K/2K/4K |
| `google/gemini-3.1-flash-lite-image` | 14 | Existing Gemini route; 1K |
| `google/gemini-2.5-flash-image` | 16 | Existing legacy Gemini route |
| `openai/gpt-image-2.5-sunburst` | 16 | Custom dimensions, quality through max, transparency, optional alpha mask |
| `openai/gpt-image-2.5-flare` | 16 | Custom dimensions, quality through max, transparency, optional alpha mask |
| `openai/gpt-image-2` | 16 | Custom dimensions, quality through high, opaque output, optional alpha mask |
| `openai/gpt-image-1.5` | 16 | Three fixed sizes, quality through high, transparency, optional alpha mask |
| `openai/gpt-image-1` | 16 | Three fixed sizes, quality through high, transparency, optional alpha mask |
| `openai/gpt-image-1-mini` | 16 | Three fixed sizes, quality through high, transparency, optional alpha mask |
| `bfl/flux-2-flex` | 8 | Image files; output size, PNG/JPEG, seed |
| `bfl/flux-2-klein-4b` | 4 | Image files; output size, PNG/JPEG, seed |
| `bfl/flux-2-klein-9b` | 4 | Image files; output size, PNG/JPEG, seed |
| `bfl/flux-2-max` | 8 | Image files; output size, PNG/JPEG, seed |
| `bfl/flux-2-pro` | 8 | Image files; output size, PNG/JPEG, seed |
| `bfl/flux-kontext-max` | 1 | Image files; aspect ratio, PNG/JPEG, seed |
| `bfl/flux-kontext-pro` | 1 | Image files; aspect ratio, PNG/JPEG, seed |
| `bfl/flux-pro-1.0-fill` | 1 | Requires a same-size PNG luminance mask: white replaces, black preserves |
| `bfl/flux-pro-1.1` | 1 | Base64 `blackForestLabs.imagePrompt` for visual conditioning; fixed size choices, PNG/JPEG, seed |
| `bfl/flux-pro-1.1-ultra` | 1 | Base64 `blackForestLabs.imagePrompt`; aspect ratio, reference influence, PNG/JPEG, seed |
| `bytedance/seedream-4.0` | 14 | Image files; 1K/2K/4K, JPEG, watermark |
| `bytedance/seedream-4.5` | 14 | Image files; 2K/4K, JPEG, watermark |
| `bytedance/seedream-5.0-lite` | 14 | Image files; 2K/3K/4K, PNG/JPEG, watermark |
| `bytedance/seedream-5.0-pro` | 10 | Image files; 1K/2K, PNG/JPEG, watermark |
| `meta/muse-image-1.0` | 4 | Image files; model-selected output dimensions/format |
| `spacexai/grok-imagine-image` | 3 | Image files; aspect ratio, up to ten outputs |
| `spacexai/grok-imagine-image-2.0` | 5 | Image files; aspect ratio, 1K/2K, up to ten outputs |

OpenAI and Grok allow 1–10 outputs per product, subject to the application's 50-output request cap. Other native profiles produce one output per product. Seedream sends its resolution tier as `providerOptions.bytedance.size`, with sequential generation disabled. Grok uses the `xai` provider-options namespace even though its Gateway ID starts with `spacexai/`. FLUX 1.1 uses visual conditioning; Kontext and FLUX.2 are more appropriate for targeted product edits. FLUX Fill's mask semantics differ from OpenAI's transparent-area mask, so changing between them clears the selected mask.

Sources: [OpenAI image guide](https://developers.openai.com/api/docs/guides/image-generation), [Google image generation](https://ai.google.dev/gemini-api/docs/image-generation), [AI SDK Black Forest Labs](https://ai-sdk.dev/providers/ai-sdk-providers/black-forest-labs), [BFL live OpenAPI schemas](https://api.bfl.ai/openapi.json), [FLUX.2 reference limits](https://docs.bfl.ai/flux_2/flux2_overview), [FLUX Ultra image prompting](https://docs.bfl.ai/flux_models/flux_1_1_pro_ultra_raw), [AI SDK ByteDance](https://ai-sdk.dev/providers/ai-sdk-providers/bytedance), [AI SDK xAI](https://ai-sdk.dev/providers/ai-sdk-providers/xai), [Grok multi-image editing](https://docs.x.ai/developers/model-capabilities/images/multi-image-editing), and [Muse's Gateway reference-image controls](https://vercel.com/ai-gateway/models/muse-image-1.0).

## In-app model guidance

Checked October 14, 2026. `schemas/image-model-guidance.ts` contains advice keyed by the exact implemented profile ID, displayed by `ModelGuidance.vue` in the image editor, Same-origin batch, People generator, and pipeline image step. It explains source versus additional references, per-job limits, output counts, supported transparency, and model-specific settings without changing request defaults or enabling provider features absent from this integration. Catalog settings also explain resolution, aspect ratio, seed, watermark, output count, and reference influence beside their controls.

For GPT Image 2.5 Sunburst and the other implemented OpenAI editors, an **input edit mask** is a same-size PNG with an alpha channel: fully transparent regions guide the change, while opaque regions guide preservation. The mask applies to the first source of each independent job, and OpenAI warns that edits may extend beyond its outline. This application additionally requires PNG sources matching the mask dimensions; a batch reuses its mask, so every source must match. Users prepare a mask in a separate image editor and choose it from the library. There is no mask-drawing tool in the app. A black-and-white opaque PNG is not an OpenAI alpha mask. See the [OpenAI image-generation guide](https://developers.openai.com/api/docs/guides/image-generation) and [image-edit reference](https://developers.openai.com/api/reference/go/resources/images/methods/edit).

FLUX Fill uses a **luminance mask** instead: white replaces and black preserves. Its existing validator requires a same-size PNG; alpha is not required. The UI uses this model's explicit `maskMode: luminance` and does not reuse OpenAI's inverse transparency explanation. Other currently unmasked models use prompt-described edits or visual conditioning, according to their exact profile. The source and mask routes remain the existing verified [BFL SDK image integration](https://ai-sdk.dev/providers/ai-sdk-providers/black-forest-labs).

**Output transparency** is a separate setting from an input mask. Only the five already tagged OpenAI profiles expose `Background: Transparent` through this app, using PNG or WebP. GPT Image 2 remains untagged because this app's strict schema and adapter expose only auto/opaque backgrounds, even though official provider docs now describe preview transparency. Untagged models are directed to the existing background-removal processor. No new image model, catalog-discovery pass, adapter, or transparency capability was added here.

Quality advice follows [OpenAI's current image-prompting guide](https://developers.openai.com/api/docs/guides/image-prompting): begin with an appropriate default, raise quality for a specific unmet requirement, and do not promise that higher effort always improves the result. Gemini sampling help explains randomness and probability limits while recommending blank provider defaults, following [Google's prompting guidance](https://ai.google.dev/gemini-api/docs/prompting-strategies). Resolution and mask dimensions are explained separately. All helper and UI tests use local fixtures and never make paid calls.

## Transparent-background capability

Checked October 14, 2026 against the current [OpenAI image reference](https://developers.openai.com/api/reference/cli/resources/images/methods/generate) and the application's exact-ID settings and Gateway adapters. Every profile and native catalog definition must explicitly declare `supportsTransparentBackground`. The visible **Transparent** tag describes available alpha-channel output through this application; it does not enable the background setting automatically and is independent of favourites, lifecycle, and the latest model-addition pass.

| Profile | Capability in this application |
| --- | --- |
| `openai/gpt-image-2.5-sunburst` | Transparent PNG/WebP through `background: transparent` |
| `openai/gpt-image-2.5-flare` | Transparent PNG/WebP through `background: transparent` |
| `openai/gpt-image-1.5` | Transparent PNG/WebP through `background: transparent` |
| `openai/gpt-image-1` | Transparent PNG/WebP through `background: transparent` |
| `openai/gpt-image-1-mini` | Transparent PNG/WebP through `background: transparent` |
| `openai/gpt-image-2` | Untagged: this integration permits only auto/opaque backgrounds. Official OpenAI documentation now describes transparency as preview support; verify and integrate that capability end to end before enabling it here. |
| All current Gemini, FLUX, Seedream, Muse, and Grok profiles | Untagged: no verified alpha-output control implemented in this application's Gateway route. PNG output and background-editing prompts do not establish transparency support. |
| `birefnet-lite`, `birefnet` | Transparent PNG from the dedicated local cutout processor; these are separate from Gateway image generators. |

The OpenAI settings schema rejects transparent JPEG requests and the Gateway adapter forwards the normalized background and output format. Local BiRefNet processing modifies alpha while preserving source RGB pixels and validates decoded PNG dimensions and its alpha channel. Processor sources: [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) and [rembg](https://github.com/danielgatis/rembg).

## Aliases and exclusions

`google/gemini-3.1-flash-image-preview` is an existing alias for `google/gemini-3.1-flash-image`; it does not need a duplicate selector entry. Earlier 2.5 Flash and 3 Pro preview aliases remain supported for stored history as well.

| Catalog ID | Reason not selectable |
| --- | --- |
| `prodia/flux-fast-schnell` | Gateway documents text-to-image only, without image inputs. |
| `quiverai/arrow-1.1` | Produces SVG; the current product stores and validates decoded raster imagery. |
| `recraft/recraft-v2` | No verified uploaded-reference route through Gateway. Recheck when Gateway editing support is documented. |
| `recraft/recraft-v3` | No verified uploaded-reference route through Gateway. Recheck when Gateway editing support is documented. |
| `recraft/recraft-v4` | Gateway documents text-to-image; no verified uploaded-reference route. |
| `recraft/recraft-v4-pro` | No verified uploaded-reference route through Gateway. |
| `recraft/recraft-v4.1` | No verified uploaded-reference route through Gateway. |
| `recraft/recraft-v4.1-pro` | No verified uploaded-reference route through Gateway. |
| `recraft/recraft-v4.1-utility` | No verified uploaded-reference route through Gateway. |
| `recraft/recraft-v4.1-utility-pro` | No verified uploaded-reference route through Gateway. |

The Recraft exclusions describe the verified Gateway integration, not every capability of Recraft's own API or application. Do not silently discard product pictures to make a text-only call. Sources: [Prodia Schnell](https://vercel.com/ai-gateway/models/flux-fast-schnell), [Arrow generation and vectorization](https://vercel.com/ai-gateway/models/arrow-1.1), [Recraft V2/V3 on Gateway](https://vercel.com/changelog/recraft-image-models-now-on-ai-gateway), [Recraft V4 on Gateway](https://vercel.com/changelog/recraft-v4-on-ai-gateway), and [Recraft V4.1 Utility catalog](https://vercel.com/ai-gateway/models/recraft-v4.1-utility).

## Uniform primary controls (`primaryControls`) and onboarding new models

Every selectable image model profile in `schemas/image-generation.ts` (and every catalog definition in `schemas/catalog-image-models.ts`) MUST explicitly declare `primaryControls: ImageModelPrimaryControls` (defined in `schemas/image-resolution-presets.ts`). TypeScript rejects any profile missing this field.

The UI renders one consistent primary control card (`app/components/generation-settings/ModelPrimaryControls.vue`) across Edit, Same-origin batch, People, and Pipelines (including local `Resize` and `Crop` nodes):

1. **Aspect ratio dropdown** pre-filled with the 8 common ratios (`9:16` first, then `3:4`, `2:3`, `4:5`, `1:1`, `16:9`, `4:3`, `3:2`), model-specific extra ratios in a bottom group, optional `Model default`, and `Custom (WxH)` where supported. Ratios not accepted by the model are shown **disabled/greyed out** with an explicit `Not supported` label.
2. **Quality dropdown** next to Aspect ratio, active with the model's exact documented quality levels or shown **disabled/greyed out** (`Not supported`) when the provider exposes no quality control.
3. **1K–2K–3K–4K resolution bar** (plus `512` where documented, e.g. Gemini 3.1 Flash), with a stepped slider over supported tiers and clickable tier buttons showing exact pixel dimensions where mapped. Unsupported tiers are rendered **disabled/greyed out** and can never be selected or submitted.
4. **Advanced settings drawer** (collapsed by default) hides secondary provider controls (sampling, safety, grounding, thinking, moderation, output compression, seed, watermark, end-user ID, etc.) while keeping them accessible and reactive.

New-selection defaults in `createDefaultSettings()` / `createCatalogImageDefaults()` (and new Pipeline `resize` / `crop` / `expand` nodes in `createPipelineNode()`) default to **`9:16`** wherever the model supports `9:16`, while keeping `aspectRatio` and `size` optional in the Zod schemas so existing stored generations and saved pipelines replay verbatim.

| Model family / ID | Aspect ratio (`9:16` default?) | 1K–4K tiers | Quality | Custom `WxH` |
| --- | --- | --- | --- | --- |
| `google/gemini-3.1-flash-image` | All 14 Gemini ratios (**9:16 default**) | `512`, `1K`, `2K`, `4K` (`3K` disabled) | Disabled | No |
| `google/gemini-3-pro-image` | 10 standard Gemini ratios (**9:16 default**) | `1K`, `2K`, `4K` (`3K` disabled) | Disabled | No |
| `google/gemini-3.1-flash-lite-image` | All 14 Gemini ratios (**9:16 default**) | Fixed `1K` (`2K–4K` disabled) | Disabled | No |
| `google/gemini-2.5-flash-image` | 10 standard Gemini ratios (**9:16 default**) | Fixed `1K` (`2K–4K` disabled) | Disabled | No |
| `openai/gpt-image-2.5-sunburst`, `2.5-flare` | 8 common presets + custom (**9:16 1K default**) | `1K`, `2K`, `3K`, `4K` (+ `Auto`) | `auto..max` | Yes |
| `openai/gpt-image-2` | 8 common presets + custom (**9:16 1K default**) | `1K`, `2K`, `3K`, `4K` (+ `Auto`) | `auto..high` | Yes |
| `openai/gpt-image-1.5`, `1`, `1-mini` | `2:3`, `1:1`, `3:2` fixed sizes (`9:16` disabled) | Fixed `1K` (`2K–4K` disabled) | `auto..high` | No |
| `bfl/flux-2-*` (5 models) | `2:3`, `1:1`, `3:2` fixed sizes (`9:16` disabled) | `1K` (`2K` on `1:1` only; `3K–4K` disabled) | Disabled | No |
| `bfl/flux-pro-1.1` | `1:1` + `1024×1440` / `1440×1024` (`9:16` disabled) | Fixed `1K` (`2K–4K` disabled) | Disabled | No |
| `bfl/flux-kontext-pro`, `max`, `flux-pro-1.1-ultra` | 9 FLUX ratios (**9:16 default**) | Unsupported (all disabled) | Disabled | No |
| `bfl/flux-pro-1.0-fill` | Unsupported (matches source + mask) | Unsupported (all disabled) | Disabled | No |
| `bytedance/seedream-4.0` | Unsupported (model decides) | `1K`, `2K`, `4K` (`3K` disabled) | Disabled | No |
| `bytedance/seedream-4.5` | Unsupported (model decides) | `2K`, `4K` (`1K`, `3K` disabled) | Disabled | No |
| `bytedance/seedream-5.0-lite` | Unsupported (model decides) | `2K`, `3K`, `4K` (`1K` disabled) | Disabled | No |
| `bytedance/seedream-5.0-pro` | Unsupported (model decides) | `1K`, `2K` (`3K`, `4K` disabled) | Disabled | No |
| `meta/muse-image-1.0` | Unsupported (model decides) | Unsupported (all disabled) | Disabled | No |
| `spacexai/grok-imagine-image` | 13 Grok ratios (**9:16 default**) | Unsupported (all disabled) | Disabled | No |
| `spacexai/grok-imagine-image-2.0` | 13 Grok ratios (**9:16 default**) | `1K`, `2K` (`3K`, `4K` disabled) | Disabled | No |

### Checklist when adding a new model manually

1. Verify actual image-input editing, aspect ratios, resolution tiers / pixel limits, quality levels, and alpha-channel transparency against official provider docs and the live Gateway catalog.
2. Add the exact ID, strict Zod settings schema, and `primaryControls` declaration to `schemas/catalog-image-models.ts` (or `schemas/image-generation.ts` for native families). Never infer capabilities from model names.
3. Keep `aspectRatio` and `size` optional in the Zod schema so stored history replays verbatim, and set `9:16` in `createDefaultSettings()` / `createCatalogImageDefaults()` when the model supports `9:16`.
4. Wire provider options in `server/utils/catalogImageOptions.ts` or `server/utils/useGateway.ts`, keep complex/secondary controls in the collapsed `Advanced settings` slot, and add guidance/i18n entries in `schemas/image-model-guidance.ts` and `i18n/locales/{en,hu}/models.json`.
5. Update this catalog table and run `npm test`, `npx nuxi typecheck`, and `npm run build` — tests automatically cross-check every model's `primaryControls` against its strict Zod schema and SSR/interactive rendering.

## Next refresh

“Add new models” means repeat this audit across the entire live catalog, update these decisions, and integrate each eligible missing model end to end. Profiles are in `schemas/image-generation.ts`; the additional native-provider schemas and controls are in `schemas/catalog-image-models.ts`. Use exact IDs and strict settings; never infer editing support from a model name or description. Do not enable a model with an unverified reference-image path. Routine verification uses mocked Gateway HTTP calls and never purchases generations.

Every addition or refresh must also audit alpha-channel output, declare the explicit transparency capability and `primaryControls` metadata, maintain the **Transparent** tags across selectors and the uniform Aspect Ratio / Quality / 1K–4K primary bar with disabled unsupported controls, and update capability/settings/UI regression coverage. Leave unverified or unavailable integration capabilities untagged or disabled until they are implemented and verified.

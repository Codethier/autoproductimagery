import {createHash} from 'node:crypto'
import {createError} from 'h3'
import type {AssetActor, AssetRecord} from './assetAccess'

export const IMAGE_PREVIEW_SIZES = [160, 480, 960, 1600] as const
export type ImagePreviewSize = typeof IMAGE_PREVIEW_SIZES[number]

export const IMAGE_DOWNLOAD_FORMATS = ['webp', 'png'] as const
export type ImageDownloadFormat = typeof IMAGE_DOWNLOAD_FORMATS[number]

export type ImageDeliveryOptions = {
    preview?: ImagePreviewSize
    format?: ImageDownloadFormat
}

/** A fixed set prevents arbitrary transform dimensions and cache-key amplification. */
export function parseImagePreviewSize(query: Record<string, unknown>): ImagePreviewSize | undefined {
    if (Object.keys(query).some(key => key !== 'preview')) {
        throw createError({statusCode: 400, statusMessage: 'Invalid image preview request'})
    }
    if (query.preview === undefined) return undefined
    if (typeof query.preview !== 'string' || !IMAGE_PREVIEW_SIZES.some(size => String(size) === query.preview)) {
        throw createError({statusCode: 400, statusMessage: 'Invalid image preview size'})
    }
    return Number(query.preview) as ImagePreviewSize
}

/** Allow either a bounded preview size OR a full-size WebP/PNG download format, never both. */
export function parseImageDeliveryOptions(query: Record<string, unknown>): ImageDeliveryOptions {
    for (const key of Object.keys(query)) {
        if (key !== 'preview' && key !== 'format') {
            throw createError({statusCode: 400, statusMessage: 'Invalid image delivery request'})
        }
    }
    if (query.preview !== undefined && query.format !== undefined) {
        throw createError({statusCode: 400, statusMessage: 'Preview size and download format cannot be combined'})
    }
    if (query.preview !== undefined) {
        if (typeof query.preview !== 'string' || !IMAGE_PREVIEW_SIZES.some(size => String(size) === query.preview)) {
            throw createError({statusCode: 400, statusMessage: 'Invalid image preview size'})
        }
        return {preview: Number(query.preview) as ImagePreviewSize}
    }
    if (query.format !== undefined) {
        if (typeof query.format !== 'string' || !IMAGE_DOWNLOAD_FORMATS.includes(query.format as ImageDownloadFormat)) {
            throw createError({statusCode: 400, statusMessage: 'Invalid image download format'})
        }
        return {format: query.format as ImageDownloadFormat}
    }
    return {}
}

const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic|heif)$/i

export function imageDownloadFilename(name: string, format: ImageDownloadFormat): string {
    const cleaned = name.replace(/[\x00-\x1f\x7f"/\\]/g, '_').trim() || 'image'
    const base = cleaned.replace(IMAGE_EXTENSION_PATTERN, '') || 'image'
    return `${base}.${format}`
}

export function contentDispositionAttachment(filename: string): string {
    const sanitized = filename.replace(/[\x00-\x1f\x7f"/\\]/g, '_').trim() || 'image'
    const ascii = sanitized.replace(/[^\x20-\x7e]/g, '_').replace(/[\\"]/g, '_') || 'image'
    const encoded = encodeURIComponent(sanitized).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/** Registry URLs are immutable. Scope the validator to the current account and representation.
 * Weak validators describe equivalent pixels; encoder upgrades may change WebP bytes. */
export function imageDeliveryEtag(
    actor: AssetActor,
    row: AssetRecord,
    preview?: ImagePreviewSize,
    format?: ImageDownloadFormat,
): string {
    const revision = imageDeliveryRevision(row, preview, format)
    return `W/"${createHash('sha256').update(JSON.stringify([actor.organizationId, actor.userId, revision])).digest('base64url')}"`
}

export function imageDeliveryRevision(
    row: AssetRecord,
    preview?: ImagePreviewSize,
    format?: ImageDownloadFormat,
): string {
    const variant = preview !== undefined ? preview : format !== undefined ? `format:${format}` : 'original'
    return createHash('sha256').update(JSON.stringify(['image-delivery-v1', row.id, row.url,
        row.byteSize, row.mimeType, row.width, row.height, new Date(row.updatedAt).toISOString(), variant])).digest('base64url')
}

export function matchesImageEtag(header: string | undefined, etag: string): boolean {
    if (!header || header.length > 4096) return false
    const value = etag.replace(/^W\//, '')
    return header.split(',').some(part => {
        const candidate = part.trim()
        return candidate === '*' || candidate.replace(/^W\//, '') === value
    })
}

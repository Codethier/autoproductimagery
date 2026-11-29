export type ImagePreviewSize = 160 | 480 | 960 | 1600
export type ImageDownloadFormat = 'webp' | 'png'

const IMAGE_API_PREFIX = '/api/data/'
const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic|heif)$/i

/** Stored URLs are already canonically encoded by the server. Never encode them twice. */
export function imageDownloadUrl(source: string, format?: ImageDownloadFormat): string {
  if (!source) return ''
  if (source.startsWith('//')) return ''
  if (/^[a-z][a-z\d+.-]*:/i.test(source)) {
    return /^(?:https?:|data:|blob:)/i.test(source) ? source : ''
  }

  const url = source.startsWith('/api/')
    ? source
    : `/api/data${source.startsWith('/') ? source : `/${source}`}`
  if (!url.startsWith(IMAGE_API_PREFIX)) return url

  // A preview may be passed by a caller, but downloads always use full-size pixels.
  const hashIndex = url.indexOf('#')
  const hash = hashIndex === -1 ? '' : url.slice(hashIndex)
  const beforeHash = hashIndex === -1 ? url : url.slice(0, hashIndex)
  const queryIndex = beforeHash.indexOf('?')
  const pathPart = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex)
  const query = new URLSearchParams(queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1))
  query.delete('preview')
  if (format) query.set('format', format)
  else query.delete('format')
  const remaining = query.toString()
  return `${pathPart}${remaining ? `?${remaining}` : ''}${hash}`
}

/** Rename a downloaded filename to match an explicitly chosen WebP or PNG export format. */
export function imageDownloadFilename(name: string, format?: ImageDownloadFormat): string {
  const cleaned = name.trim() || 'image'
  if (!format) return cleaned
  const base = cleaned.replace(IMAGE_EXTENSION_PATTERN, '') || 'image'
  return `${base}.${format}`
}

/** Display a bounded preview; local data/blob URLs retain their existing behavior. */
export function imagePreviewUrl(source: string, size: ImagePreviewSize = 480): string {
  const original = imageDownloadUrl(source)
  if (!original.startsWith(IMAGE_API_PREFIX)) return original
  const hashIndex = original.indexOf('#')
  const hash = hashIndex === -1 ? '' : original.slice(hashIndex)
  const beforeHash = hashIndex === -1 ? original : original.slice(0, hashIndex)
  return `${beforeHash}${beforeHash.includes('?') ? '&' : '?'}preview=${size}${hash}`
}

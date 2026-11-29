import path from 'node:path'
import {
  assertMethod,
  createError,
  defineEventHandler,
  getHeader,
  getQuery,
  send,
  setHeader,
  setResponseStatus,
} from 'h3'
import { ImagePathSchema } from '../../../schemas/image-generation'
import { useMcpAuth } from '../../utils/mcpTokens'
import { useUserFS } from '../../utils/useUserFS'
import { contentDispositionAttachment, parseImageDeliveryOptions } from '../../utils/imageDeliveryPolicy'

function fallbackDownloadFilename(imagePath: string, mimeType: string): string {
  const rawBase = path.posix.basename(imagePath)
  let decoded = rawBase
  try {
    decoded = decodeURIComponent(rawBase)
  } catch {
    decoded = rawBase
  }
  const clean = decoded.replace(/[\x00-\x1f\x7f/\\"]/g, '').trim().slice(0, 180)
  if (clean && clean !== '.' && clean !== '..') return clean
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp'
  return `image.${ext}`
}

export default defineEventHandler(async (event) => {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Authorization')
  setHeader(event, 'x-content-type-options', 'nosniff')
  assertMethod(event, 'GET')

  const actor = await useMcpAuth(event)
  const query = getQuery(event)
  const { url: rawUrl, ...deliveryQuery } = query
  const parsedUrl = ImagePathSchema.safeParse(typeof rawUrl === 'string' ? rawUrl : '')
  if (!parsedUrl.success) {
    throw createError({ statusCode: 400, statusMessage: 'A valid /images/... url query parameter is required.' })
  }

  const { preview, format } = parseImageDeliveryOptions(deliveryQuery)
  const imageFs = await useUserFS(actor)
  const ifNoneMatch = getHeader(event, 'if-none-match')
  const image = format
    ? await imageFs.getImageForDelivery(parsedUrl.data, preview, ifNoneMatch, format)
    : await imageFs.getImageForDelivery(parsedUrl.data, preview, ifNoneMatch)

  setHeader(event, 'cache-control', 'private, no-cache, must-revalidate')
  setHeader(event, 'etag', image.etag)
  if (image.notModified) {
    setResponseStatus(event, 304)
    return send(event)
  }

  const downloadName = image.downloadName ?? fallbackDownloadFilename(parsedUrl.data, image.mimeType)
  setHeader(event, 'content-disposition', contentDispositionAttachment(downloadName))
  setHeader(event, 'content-type', image.mimeType)
  setHeader(event, 'content-length', image.buffer.byteLength)
  await send(event, image.buffer)
})

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { assertMethod, defineEventHandler, setHeader } from 'h3'
import type { AssetFile } from '../../../schemas/image-storage'
import { useMcpAuth } from '../../utils/mcpTokens'
import { parseStreamingUpload, withUploadSlot } from '../../utils/uploadPolicy'
import { useUserFS } from '../../utils/useUserFS'

function clientFilename(value: string | undefined) {
  const base = path.basename(value || '(unnamed)')
  return base.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200) || '(unnamed)'
}

export default defineEventHandler(async (event) => {
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'vary', 'Authorization')
  setHeader(event, 'x-content-type-options', 'nosniff')
  assertMethod(event, 'POST')

  const actor = await useMcpAuth(event)

  return withUploadSlot(async () => {
    const { path: targetPath, files } = await parseStreamingUpload(event)
    const fs = await useUserFS(actor)
    const saved: string[] = []
    const savedFiles: AssetFile[] = []
    const failed: Array<{ filename: string; reason: string }> = []

    for (const file of files) {
      const filename = clientFilename(file.filename)
      try {
        const image = await fs.saveUpload(targetPath, file)
        saved.push(image.name)
        savedFiles.push(image)
      } catch (err: any) {
        const statusCode = Number(err?.statusCode)
        if (statusCode >= 400 && statusCode < 500) {
          failed.push({ filename, reason: err?.statusMessage || 'Invalid image' })
          continue
        }
        const diagnosticId = randomUUID()
        console.error('[mcp-upload] Could not store image', { diagnosticId, filename, error: err })
        failed.push({ filename, reason: `Could not store image (reference ${diagnosticId})` })
      } finally {
        file.data.fill(0)
        file.data = Buffer.alloc(0)
      }
    }

    return { saved, savedFiles, failed }
  })
})

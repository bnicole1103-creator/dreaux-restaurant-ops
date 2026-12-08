import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'

const source = readFileSync('src/lib/attachmentSize.ts', 'utf8')
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}})
const {attachmentLimit, videoUploadHint, AttachmentSizeError, assertAttachmentSize, attachmentRejection} =
 await import('data:text/javascript;base64,' + Buffer.from(compiled.outputText).toString('base64'))

const video = {type: 'video/quicktime', size: attachmentLimit * 2}
assert.doesNotThrow(() => assertAttachmentSize({...video, size: attachmentLimit}))
const clipBytes = 90 * 4_000_000 / 8
assert.equal(clipBytes, 45_000_000)
assert.doesNotThrow(() => assertAttachmentSize({...video, size: clipBytes}))
assert.match(videoUploadHint, /90-second clip.*4 Mbps/)
assert.throws(() => assertAttachmentSize({...video, size: attachmentLimit + 1}), AttachmentSizeError)
const oversizedVideo = new AttachmentSizeError(video)
assert.match(await attachmentRejection(oversizedVideo, async () => 60), /60 seconds long.*100\.0 MB.*50 MB.*28 seconds/)
assert.match(await attachmentRejection(oversizedVideo, async () => 90), /90 seconds long.*42 seconds.*90-second clip/)
assert.match(await attachmentRejection(oversizedVideo, async () => 3), /about 1 second at the same quality/)
assert.doesNotMatch(await attachmentRejection(oversizedVideo, async () => 1), /trim to about 0 seconds/)
assert.match(await attachmentRejection(oversizedVideo, async () => Infinity), /Duration couldn’t be read/)
assert.match(await attachmentRejection(oversizedVideo, async () => {throw Error('Unsupported codec')}), /under 50 MB/)

const unexpectedMetadataRead = async () => assert.fail('Only non-empty videos need metadata')
assert.match(await attachmentRejection(new AttachmentSizeError({...video, size: 0}), unexpectedMetadataRead), /empty/)
assert.match(await attachmentRejection(new AttachmentSizeError({...video, type: 'image/png'}), unexpectedMetadataRead), /50 MB or smaller/)

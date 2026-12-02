import { describe, expect, it } from 'vitest'
import { ArchiveClient, ProblemError, CHAT_REPORT_REASONS, type ChatReportBody } from '../src/index'

const body: ChatReportBody = { vod_id: '2345678901', offset_seconds: 1834.2, source: 'replay', message_id: '6f1c', reason: 'spam', note: 'same link' }

function client(answer: () => Response) {
  const calls: { url: string; init: RequestInit }[] = []
  const c = new ArchiveClient({
    apiBase: 'https://archive.test/',
    fetch: async (url, init) => {
      calls.push({ url, init: init ?? {} })
      return answer()
    },
  })
  return { c, calls }
}

describe('ArchiveClient.reportChat', () => {
  it('posts the report as JSON, with no account fields, and resolves on 204', async () => {
    const { c, calls } = client(() => new Response(null, { status: 204 }))
    await expect(c.reportChat(body)).resolves.toBeUndefined()
    expect(calls[0]!.url).toBe('https://archive.test/api/v2/chat-reports')
    expect(calls[0]!.init.method).toBe('POST')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(body)
  })

  it('throws the problem with its code and Retry-After when rate limited', async () => {
    const { c } = client(
      () => new Response(JSON.stringify({ code: 'rate_limited', title: 'Too many requests' }), { status: 429, headers: { 'content-type': 'application/problem+json', 'retry-after': '120' } }),
    )
    const err = await c.reportChat(body).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ProblemError)
    expect(err).toMatchObject({ status: 429, code: 'rate_limited', retryAfter: 120 })
  })

  it('throws a 404 message_not_found', async () => {
    const { c } = client(() => new Response(JSON.stringify({ code: 'message_not_found' }), { status: 404, headers: { 'content-type': 'application/problem+json' } }))
    await expect(c.reportChat(body)).rejects.toMatchObject({ status: 404, code: 'message_not_found' })
  })

  it('offers the archive reasons', () => {
    expect(CHAT_REPORT_REASONS).toEqual(['spam', 'harassment', 'hate', 'sexual', 'violence', 'other'])
  })
})

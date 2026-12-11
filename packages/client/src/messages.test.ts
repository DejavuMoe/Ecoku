import { describe, expect, it } from 'vitest'
import { getMessages, SERVER_CHALLENGE_REQUIRED } from './messages'

describe('comment locale catalog', () => {
  it('provides distinct Simplified Chinese, Traditional Chinese and English UI copy', () => {
    expect(getMessages('zh-CN').submitComment).toBe('发布')
    expect(getMessages('zh-Hant').submitComment).toBe('發布')
    expect(getMessages('en').submitComment).toBe('Post')
    expect(getMessages('en').contentTooLong(3)).toBe('Comment content must be 3 characters or fewer.')
  })

  it('keeps every locale complete without Simplified Chinese leaking into Traditional Chinese', () => {
    const keys = Object.keys(getMessages('zh-CN')).sort()
    expect(Object.keys(getMessages('zh-Hant')).sort()).toEqual(keys)
    expect(Object.keys(getMessages('en')).sort()).toEqual(keys)
    expect(getMessages('zh-Hant').reply).toBe('回覆')
    expect(getMessages('zh-Hant').submitReply).toBe('回覆')
  })

  it('names the reply target, the over-limit count and the linked comment in every language', () => {
    const zh = getMessages('zh-CN')
    const hant = getMessages('zh-Hant')
    const en = getMessages('en')
    expect([zh.replyAction('Alice'), hant.replyAction('Alice'), en.replyAction('Alice')])
      .toEqual(['回复 Alice', '回覆 Alice', 'Reply to Alice'])
    expect([zh.overLimit(12), hant.overLimit(12), en.overLimit(12)])
      .toEqual(['超出 12 字', '超出 12 字', '12 over the limit'])
    expect([zh.replyPreview, hant.replyPreview, en.replyPreview]).toEqual(['回复预览', '回覆預覽', 'Reply preview'])
    expect([zh.deepLinkMissing, hant.deepLinkMissing, en.deepLinkMissing])
      .toEqual(['未找到链接指向的评论。', '找不到連結指向的評論。', 'The linked comment was not found.'])
    expect([zh.unknownTime, hant.unknownTime, en.unknownTime]).toEqual(['时间未知', '時間未知', 'Unknown time'])
    expect([zh.stickerAlt('Wave'), hant.stickerAlt('Wave'), en.stickerAlt('Wave')])
      .toEqual(['[表情：Wave]', '[貼圖：Wave]', '[Sticker: Wave]'])
  })

  it('keeps half-width spaces between Chinese and Latin text or digits in the new copy', () => {
    for (const locale of ['zh-CN', 'zh-Hant'] as const) {
      const copy = getMessages(locale)
      for (const text of [copy.replyAction('Alice'), copy.overLimit(3)]) {
        expect(text).not.toMatch(/[\u4e00-\u9fff][A-Za-z0-9]|[A-Za-z0-9][\u4e00-\u9fff]/)
      }
    }
  })

  it('matches the server default empty message in Simplified Chinese', () => {
    const zh = getMessages('zh-CN')
    expect(`${zh.emptyTitle}\n${zh.emptyBody}`).toBe('还没有评论\n成为第一个留下评论的人。')
    expect(SERVER_CHALLENGE_REQUIRED).toBe(zh.challengeRequired)
  })
})

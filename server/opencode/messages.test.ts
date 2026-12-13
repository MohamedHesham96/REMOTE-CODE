import { describe, expect, it } from "vitest"
import type { OpenCodeClient, SessionMessageInfo } from "@opencode/client"
import { listSessionMessages, MAX_MESSAGE_PAGES, MESSAGE_PAGE_SIZE } from "./messages.js"

type Page = { data: SessionMessageInfo[]; cursor: { previous?: string | null; next?: string | null } }

function userMessage(id: string): SessionMessageInfo {
  return { id, type: "user", time: { created: Number(id.replace(/\D/g, "")) || 1 }, text: `prompt ${id}` }
}

// عميل وهمي يعيد الصفحات بالترتيب ويسجّل المؤشرات المرسلة إليه.
function fakeClient(pages: Page[]): { client: OpenCodeClient; cursors: Array<string | undefined>; orders: Array<string | undefined>; limits: number[] } {
  const cursors: Array<string | undefined> = []
  const orders: Array<string | undefined> = []
  const limits: number[] = []
  const client = {
    message: {
      list: (input: { cursor?: string; limit?: number; order?: string }) => {
        cursors.push(input.cursor)
        orders.push(input.order)
        limits.push(input.limit ?? 0)
        const index = cursors.length - 1
        return Promise.resolve(pages[index] ?? { data: [], cursor: { next: null } })
      },
    },
  } as unknown as OpenCodeClient
  return { client, cursors, orders, limits }
}

describe("listSessionMessages", () => {
  it("follows the next cursor so the oldest user message is not lost", async () => {
    const pages: Page[] = [
      { data: [userMessage("m300")], cursor: { next: "p2" } },
      { data: [userMessage("m200")], cursor: { next: "p3" } },
      { data: [], cursor: { next: "p3" } },
    ]
    const { client, cursors, orders, limits } = fakeClient(pages)

    const messages = await listSessionMessages(client, "ses_1")

    expect(messages.map((message) => message.id)).toEqual(["m300", "m200"])
    expect(cursors).toEqual([undefined, "p2", "p3"])
    // المحرك يرفض `order` مع المؤشر، لذا يجب ألا يُرسل في أي صفحة.
    expect(orders).toEqual([undefined, undefined, undefined])
    expect(limits).toEqual([MESSAGE_PAGE_SIZE, MESSAGE_PAGE_SIZE, MESSAGE_PAGE_SIZE])
  })

  it("keeps one copy of a message that shows up on two pages", async () => {
    const pages: Page[] = [
      { data: [userMessage("m3"), userMessage("m2")], cursor: { next: "p2" } },
      { data: [userMessage("m2"), userMessage("m1")], cursor: { next: null } },
    ]
    const { client } = fakeClient(pages)

    const messages = await listSessionMessages(client, "ses_1")

    expect(messages.map((message) => message.id)).toEqual(["m3", "m2", "m1"])
  })

  it("stops on an empty page even when the engine keeps the next cursor", async () => {
    const { client, cursors } = fakeClient([{ data: [], cursor: { next: "loop" } }])

    expect(await listSessionMessages(client, "ses_1")).toEqual([])
    expect(cursors).toHaveLength(1)
  })

  it(`caps the walk at ${MAX_MESSAGE_PAGES} pages`, async () => {
    const pages: Page[] = Array.from({ length: MAX_MESSAGE_PAGES + 5 }, (_, index) => ({
      data: [userMessage(`m${index}`)],
      cursor: { next: `p${index + 1}` },
    }))
    const { client, cursors } = fakeClient(pages)

    expect(await listSessionMessages(client, "ses_1")).toHaveLength(MAX_MESSAGE_PAGES)
    expect(cursors).toHaveLength(MAX_MESSAGE_PAGES)
  })
})

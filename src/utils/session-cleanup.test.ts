import { describe, expect, it } from "vitest"
import type { SessionRequest } from "../types"
import { canAutoDeleteSession } from "./session-cleanup"

const request = { id: "req_1" } as SessionRequest

describe("canAutoDeleteSession", () => {
  it("يسمح بحذف مسودة أنشأها هذا الجهاز ولم تصلها رسائل", () => {
    expect(canAutoDeleteSession("ses_draft", new Set(["ses_draft"]), [])).toBe(true)
  })

  it("يرفض حذف جلسة لم ينشئها هذا الجهاز حتى لو بدت فاضية", () => {
    expect(canAutoDeleteSession("ses_desktop", new Set(["ses_draft"]), [])).toBe(false)
    expect(canAutoDeleteSession("ses_desktop", new Set(), [])).toBe(false)
  })

  it("يرفض حذف أي جلسة فيها رسالة مهما كان مصدرها", () => {
    expect(canAutoDeleteSession("ses_draft", new Set(["ses_draft"]), [request])).toBe(false)
  })

  it("يرفض الحذف لما مفيش جلسة محددة", () => {
    expect(canAutoDeleteSession(null, new Set(["ses_draft"]), [])).toBe(false)
  })
})

import express from "express"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Project } from "../opencode/types.js"
import { registerProjectRoutes } from "./projects.js"
import type { RouteContext } from "./context.js"

// اختبار HTTP حقيقي على بورت 0: القائمة لازم تطابق مشاريع الديسكتوب،
// والبديل عند غيابها هو المشاريع اللي لها محادثات — لا القائمة الخام.
let server: Server
let base = ""
let used: Set<string> | null = null
let projects: Project[] = []
let configured = "/srv/app"
let preferred: ReadonlySet<string> | null | undefined

function project(id: string, worktree: string, sessionCount: number): Project {
  return { id, worktree, time: { created: 1, updated: sessionCount }, sessionCount }
}

beforeEach(async () => {
  used = null
  projects = []
  configured = "/srv/app"
  preferred = undefined
  const app = express()
  app.use(express.json())
  const ctx = {
    openCode: {
      projects: async (ids?: ReadonlySet<string> | null) => { preferred = ids; return projects },
      defaultProjectDirectory: configured,
      selectedProject: async (list: Project[]) => list.find((item) => item.worktree === configured) ?? null,
      selectProject: async (key: string) => projects.find((item) => item.id === key || item.worktree === key),
    },
    desktopProjects: {
      usedProjectIds: async () => used,
    },
    connection: {
      handleError: vi.fn((_error: unknown, response: { status: (code: number) => { json: (body: unknown) => void } }) => response.status(500).json({ error: "SERVER_ERROR" })),
    },
  } as unknown as RouteContext
  registerProjectRoutes(app, ctx)
  server = createServer(app)
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve) })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise<void>((resolve) => { server.close(() => resolve()) })
})

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}

describe("GET /api/project", () => {
  it("shows exactly the projects the desktop app lists", async () => {
    projects = [
      project("used", "/srv/used", 3),
      project("old", "/srv/old", 9),
      project("temp", "/tmp/session-scratch", 0),
    ]
    used = new Set(["used"])

    const { body } = await call("GET", "/api/project")
    expect((body.projects as Project[]).map((item) => item.id)).toEqual(["used"])
  })

  it("يُمرّر هويات الديسكتوب لمصدر المشاريع ليختار هوية المجلد الصحيحة", async () => {
    projects = [project("used", "/srv/used", 3)]
    used = new Set(["used"])

    await call("GET", "/api/project")
    expect(preferred).toBe(used)
  })

  it("keeps the configured project visible even when the desktop list omits it", async () => {
    projects = [
      project("used", "/srv/used", 3),
      project("app", "/srv/app", 0),
    ]
    used = new Set(["used"])

    const { body } = await call("GET", "/api/project")
    expect((body.projects as Project[]).map((item) => item.id)).toEqual(["used", "app"])
    expect((body.selected as Project | null)?.id).toBe("app")
  })

  it("falls back to projects with conversations when the desktop state is unavailable", async () => {
    projects = [
      project("with-sessions", "/srv/real", 2),
      project("scratch", "/tmp/scratch", 0),
      project("app", "/srv/app", 0),
    ]
    used = null

    const { body } = await call("GET", "/api/project")
    expect((body.projects as Project[]).map((item) => item.id)).toEqual(["with-sessions", "app"])
  })

  it("does not return a selected project that is filtered out", async () => {
    configured = "/srv/absent"
    projects = [
      project("used", "/srv/used", 1),
      project("app", "/srv/app", 1),
    ]
    used = new Set(["used"])

    const { body } = await call("GET", "/api/project")
    expect(body.selected).toBeNull()
  })
})

describe("POST /api/project/select", () => {
  it("rejects a request without a project", async () => {
    const { status, body } = await call("POST", "/api/project/select", {})
    expect(status).toBe(400)
    expect(body.error).toBe("PROJECT_REQUIRED")
  })
})

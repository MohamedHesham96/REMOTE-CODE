import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { DesktopProjectSource, parseUsedProjectIds } from "./desktop-projects.js"

describe("parseUsedProjectIds", () => {
  it("merges every server scope and the last selected project", () => {
    const state = JSON.stringify({
      usedProjectIDs: {
        local: ["alpha", "beta"],
        ssh: ["gamma"],
      },
      lastProjectID: { local: "delta" },
    })
    expect(parseUsedProjectIds(state)).toEqual(["alpha", "beta", "gamma", "delta"])
  })

  it("ignores empty and non-string entries", () => {
    expect(parseUsedProjectIds(JSON.stringify({ usedProjectIDs: { local: ["ok", "  ", 42, null] } }))).toEqual(["ok"])
  })

  it("returns null for missing or broken state so the caller can fall back", () => {
    expect(parseUsedProjectIds(undefined)).toBeNull()
    expect(parseUsedProjectIds("")).toBeNull()
    expect(parseUsedProjectIds("not json")).toBeNull()
  })

  it("returns an empty list when the desktop state is valid but has no projects", () => {
    expect(parseUsedProjectIds(JSON.stringify({ usedProjectIDs: {} }))).toEqual([])
  })
})

describe("DesktopProjectSource", () => {
  let dir = ""
  let dbFile = ""

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "desktop-projects-"))
    dbFile = join(dir, "drafts.sqlite")
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("reads the used project ids from the desktop state database", async () => {
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(dbFile)
    db.exec("create table state (name text not null, key text not null, value text not null, updated_at integer not null)")
    db.prepare("insert into state values (?, ?, ?, ?)").run(
      "opencode.global.dat",
      "server",
      JSON.stringify({ usedProjectIDs: { local: ["one", "two"] } }),
      1,
    )
    db.close()

    const source = new DesktopProjectSource(() => dbFile)
    expect(await source.usedProjectIds()).toEqual(new Set(["one", "two"]))
  })

  it("returns null when the desktop state file is missing", async () => {
    const source = new DesktopProjectSource(() => join(dir, "missing.sqlite"))
    expect(await source.usedProjectIds()).toBeNull()
  })

  it("returns null when the row is not the desktop server state", async () => {
    const { DatabaseSync } = await import("node:sqlite")
    const db = new DatabaseSync(dbFile)
    db.exec("create table state (name text not null, key text not null, value text not null, updated_at integer not null)")
    db.prepare("insert into state values (?, ?, ?, ?)").run("opencode.global.dat", "settings", "{}", 1)
    db.close()

    const source = new DesktopProjectSource(() => dbFile)
    expect(await source.usedProjectIds()).toBeNull()
  })
})

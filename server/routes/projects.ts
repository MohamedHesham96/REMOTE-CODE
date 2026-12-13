import type { Express } from "express"
import { getServerLang, serverMessage } from "../i18n.js"
import { directoryKey } from "../opencode/utils.js"
import type { Project } from "../opencode/types.js"
import type { RouteContext } from "./context.js"

// المشاريع المعروضة = نفس اللي تطبيق الديسكتوب بيعرضه. المصدر هو
// `usedProjectIDs` في قاعدة حالة الديسكتوب (server/desktop-projects.ts)، مش
// `project.list` الخام اللي بيحتوي كل مجلد فُتح يومًا ما — ومنها مجلدات
// اختبار مؤقتة وقوائم قديمة. لو الديسكتوب مش متاح، البديل هو المشاريع اللي
// لها محادثات جذرية فعلية: أقرب تقريب ممكن من «مستخدم» من غير تخمين.
function visibleProjects(all: Project[], used: Set<string> | null, configured: string): Project[] {
  const configuredKey = directoryKey(configured)
  return all.filter((project) => {
    if (directoryKey(project.worktree) === configuredKey) {
      return true
    }
    if (used) {
      return used.has(project.id)
    }
    return (project.sessionCount ?? 0) > 0
  })
}

export function registerProjectRoutes(app: Express, ctx: RouteContext): void {
  app.get("/api/project", async (request, response) => {
    try {
      const used = await ctx.desktopProjects.usedProjectIds()
      const all = await ctx.openCode.projects(used)
      const projects = visibleProjects(all, used, ctx.openCode.defaultProjectDirectory)
      response.json({
        projects,
        selected: await ctx.openCode.selectedProject(projects),
      })
    } catch (error) {
      ctx.connection.handleError(error, response, request)
    }
  })

  app.post("/api/project/select", async (request, response) => {
    try {
      const worktree = typeof request.body?.worktree === "string" ? request.body.worktree : ""
      const id = typeof request.body?.id === "string" ? request.body.id : ""
      const projectKey = worktree || id
      if (!projectKey) {
        response.status(400).json({ error: "PROJECT_REQUIRED", message: serverMessage("projectRequired", getServerLang(request)) })
        return
      }
      response.json({ project: await ctx.openCode.selectProject(projectKey) })
    } catch (error) {
      ctx.connection.handleError(error, response, request)
    }
  })
}

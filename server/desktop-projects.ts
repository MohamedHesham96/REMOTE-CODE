import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// قائمة المشاريع اللي بيظهرها تطبيق الديسكتوب ليست `project.list` الخام:
// الديسكتوب بيحفظ «المشاريع المستخدمة» في قاعدة حالته المحلية (drafts.sqlite)
// تحت `server.usedProjectIDs` لكل نطاق اتصال، وبيرشّح بيها قائمته. قاعدة
// المحرك المشتركة فيها كذلك كل مجلد اتفتح ولو مرة — بما في ذلك مجلدات اختبار
// مؤقتة — فلو عرضناها كما هي يظهر في الهاتف ما لا يراه المستخدم في الديسكتوب.
// المصدر هنا هو نفس ملف الديسكتوب، فالقائمتان تتطابقان بدون قائمة يدوية.
//
// الملف يُقرأ للقراءة فقط (WAL بيسمح بذلك والديسكتوب شغّال)، وأي فشل أو غياب
// بيرجّع `null` عشان المسار يقع على بديل آمن بدل ما يفضي القائمة أو يوقع الطلب.

const STATE_NAME = "opencode.global.dat"
const STATE_KEY = "server"
// الديسكتوب بيغيّر الملف عند فتح مشروع جديد؛ ثانية أو ثانيتين كفاية، والكاش
// القصير يمنع فتح ملف SQLite مع كل poll لقائمة المشاريع.
const CACHE_MS = 5_000

interface DesktopServerState {
  usedProjectIDs?: unknown
  lastProjectID?: unknown
}

// منهجية اسم مجلد بيانات التطبيق تختلف بين المنصات وإصدارات Electron، فنجرّب
// الأسماء الشائعة بالترتيب ونختار أول ملف موجود.
function candidateDirectories(): string[] {
  const names = ["ai.opencode.desktop", "opencode-desktop", "opencode"]
  if (process.platform === "win32") {
    const appData = process.env.APPDATA
    return appData ? names.map((name) => join(appData, name)) : []
  }
  if (process.platform === "darwin") {
    return names.map((name) => join(homedir(), "Library", "Application Support", name))
  }
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
  return names.map((name) => join(configHome, name))
}

export function findDesktopStatePath(): string | null {
  for (const directory of candidateDirectories()) {
    const file = join(directory, "drafts.sqlite")
    if (existsSync(file)) {
      return file
    }
  }
  return null
}

// قراءة نقية (بدون IO) عشان تتختبر من غير قاعدة بيانات: بتجمع معرفات كل
// النطاقات (local/ssh/wsl) وآخر مشروع مختار، لأن الهاتف مش محتاج يعرف مصدر
// المشروع — المهم أنه اتفتح في الديسكتوب.
export function parseUsedProjectIds(value: unknown): string[] | null {
  if (typeof value !== "string" || !value.trim()) {
    return null
  }
  let parsed: DesktopServerState
  try {
    parsed = JSON.parse(value) as DesktopServerState
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== "object") {
    return null
  }
  const ids = new Set<string>()
  const collect = (input: unknown): void => {
    if (typeof input === "string") {
      if (input.trim()) {
        ids.add(input.trim())
      }
      return
    }
    if (Array.isArray(input)) {
      for (const item of input) {
        collect(item)
      }
      return
    }
    if (input && typeof input === "object") {
      for (const list of Object.values(input)) {
        collect(list)
      }
    }
  }
  collect(parsed.usedProjectIDs)
  collect(parsed.lastProjectID)
  return [...ids]
}

// استيراد `node:sqlite` بيطبع تحذيرًا تجريبيًا على stderr أول مرة. التطبيق
// مقصود إنه يفضل هادي في الإقلاع (مفيش سطور إلا الأخطاء)، والتحذير ده مش
// خطأ ولا بيفيد المستخدم — فبنفلتره لحظة الاستيراد بس، وأي تحذير تاني بيمر.
async function importSqlite(): Promise<typeof import("node:sqlite")> {
  const original = process.emitWarning
  const emit = original as unknown as (warning: string | Error, ...args: unknown[]) => void
  process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
    const message = typeof warning === "string" ? warning : warning.message
    if (message.includes("SQLite is an experimental feature")) {
      return
    }
    emit.call(process, warning, ...args)
  }) as typeof process.emitWarning
  try {
    return await import("node:sqlite")
  } finally {
    process.emitWarning = original
  }
}

export class DesktopProjectSource {
  private cache: { at: number; ids: Set<string> | null } | null = null
  private readonly resolvePath: () => string | null

  // مسار الملف متدخّل عشان الاختبار يشتغل في ملف مؤقت
  constructor(resolvePath: () => string | null = findDesktopStatePath) {
    this.resolvePath = resolvePath
  }

  // `null` تعني أن مصدر الديسكتوب غير متاح الآن (مش مثبّت أو القاعدة مقفولة)،
  // لا أن القائمة فاضية. الفرق مهم عشان المسار يقرّر البديل.
  async usedProjectIds(): Promise<Set<string> | null> {
    const now = Date.now()
    if (this.cache && now - this.cache.at < CACHE_MS) {
      return this.cache.ids
    }
    const ids = await this.read().catch(() => null)
    this.cache = { at: now, ids }
    return ids
  }

  private async read(): Promise<Set<string> | null> {
    const filePath = this.resolvePath()
    if (!filePath) {
      return null
    }
    // dynamic import: الوحدة مدمجة في Node لكنها تجريبية، وما نحمّلهاش غير
    // لما يكون فيه ملف ديسكتوب فعلًا.
    const { DatabaseSync } = await importSqlite()
    const db = new DatabaseSync(filePath, { readOnly: true })
    try {
      const row = db.prepare("select value from state where name = ? and key = ? limit 1").get(STATE_NAME, STATE_KEY) as
        | { value?: unknown }
        | undefined
      const ids = parseUsedProjectIds(row?.value)
      return ids ? new Set(ids) : null
    } finally {
      db.close()
    }
  }
}

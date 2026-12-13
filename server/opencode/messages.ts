import type { OpenCodeClient, SessionMessageInfo } from "@opencode/client"

// المحرك يرفض أي `limit` أكبر من 200 برسالة InvalidRequestError، فهذا سقف
// الصفحة الواحدة عنده.
export const MESSAGE_PAGE_SIZE = 200

// حدّ أقصى للصفحات حمايةً من محادثة ضخمة تُقرأ كل ٢.٥ ثانية أثناء العمل. ٢٥
// صفحة (٥٠٠٠ رسالة) تغطي أطول المحادثات العملية بفارق كبير، وأي طابق أطول من
// ذلك يعني آلاف الرسائل في طلب واحد؛ والحماية أهم من إظهاره كاملًا.
export const MAX_MESSAGE_PAGES = 25

// يعيد المحرك الأحدث أولًا في صفحات سقفها ٢٠٠، ويقود المؤشر `next` إلى الأقدم.
// الاكتفاء بالصفحة الأولى كان يترك أول رسالة مستخدم (بداية المحادثة) خارج
// النافذة في المحادثات الطويلة، فتُفتح المحادثة فارغة تمامًا رغم احتوائها على
// مئات الرسائل. نقرأ الصفحات كلها (بحد أقصى)، و`turns()` يرتّبها زمنيًا بعد ذلك.
// لا يجوز تمرير `order` مع المؤشر: المحرك يرفض الجمع بينهما، والترتيب (desc)
// مشفّر أصلًا داخل المؤشر نفسه.
export async function listSessionMessages(
  client: OpenCodeClient,
  sessionID: string,
): Promise<SessionMessageInfo[]> {
  const messages: SessionMessageInfo[] = []
  // المعرفات المضافة: نفس الرسالة ممكن تتكرر بين صفحتين لو المحرك أزاح النافذة
  // أثناء الشغل، والتكرار يضاعف نص الرد وعدّاد الخطوات في `turns()`.
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < MAX_MESSAGE_PAGES; page += 1) {
    const response = await client.message.list({
      sessionID,
      limit: MESSAGE_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    })
    for (const message of response.data) {
      if (seen.has(message.id)) {
        continue
      }
      seen.add(message.id)
      messages.push(message)
    }
    // عند نهاية المحادثة يعيد المحرك صفحة فارغة مع مؤشر `next` ما زال موجودًا،
    // لذا يجب أن يوقف طول الصفحة نفسه الحلقة، وإلا استمر طلب الصفحة نفسها.
    if (!response.cursor.next || response.data.length === 0) {
      break
    }
    cursor = response.cursor.next
  }
  return messages
}

import type { SessionRequest } from "../types"
import { isRequestsEmpty } from "./storage"

// الحذف التلقائي للمحادثة "الفاضية" خطر: فشل تحميل طلباتها مؤقتًا يجعل
// القائمة فارغة، فيُمسح عمل حقيقي. لذلك لا نسمح به إلا لجلسة أنشأها هذا
// الجهاز كمسودة ولم تصلنا لها أي رسالة بعد. أي جلسة قادمة من جهاز آخر
// (الديسكتوب مثلًا) تُترك للمستخدم يحذفها يدويًا.
export function canAutoDeleteSession(
  id: string | null,
  deletableDrafts: ReadonlySet<string>,
  requests: SessionRequest[],
): boolean {
  return id !== null && deletableDrafts.has(id) && isRequestsEmpty(requests)
}

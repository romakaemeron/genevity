import { sql } from "@/lib/db/client";
import type { CallType } from "./types";

export type CriterionKind = "checklist" | "judged" | "redflag";

export interface CriterionDef {
  key: string;
  title: string;
  description: string;
  kind: CriterionKind;
  /** Sub-steps for checklist criteria (code-defined; the DB has no column for them). */
  steps: string[];
  sortOrder: number;
  active: boolean;
  /** Weight per call type. Missing/0 = not counted for that type. */
  weights: Partial<Record<CallType, number>>;
}

const GRADABLE: CallType[] = [
  "in_booking", "in_price", "in_consultation", "in_reschedule", "in_results", "in_complaint", "in_other",
  "out_callback", "out_sales", "out_other",
];
const SERVICE_TYPES = new Set<CallType>(["in_reschedule", "in_results", "in_complaint"]);

const BASE: Record<string, number> = {
  greeting: 15, needs: 15, matching: 15, recap: 15, value: 15, objections: 15, next_step: 10, safety: 0,
};
const SERVICE: Record<string, number> = { ...BASE, value: 0, matching: 10, needs: 20, recap: 20 };

function weightsFor(key: string): Partial<Record<CallType, number>> {
  const w: Partial<Record<CallType, number>> = {};
  for (const t of GRADABLE) w[t] = (SERVICE_TYPES.has(t) ? SERVICE : BASE)[key] ?? 0;
  return w;
}

const def = (
  key: string, title: string, kind: CriterionKind, sortOrder: number, description: string, steps: string[] = [],
): CriterionDef => ({ key, title, kind, sortOrder, description, steps, active: true, weights: weightsFor(key) });

/** Spec §7.4 (v1 draft; editable in admin, Elena to approve). */
export const DEFAULT_CRITERIA: CriterionDef[] = [
  def("greeting", "Привітання", "checklist", 10,
    "Привітання, назва клініки і власне ім'я адміністратора. Ім'я обов'язкове.",
    ["Привіталась («Добрий день» тощо)", "Назвала клініку GENEVITY", "Назвала своє ім'я"]),
  def("needs", "Виявлення потреби", "checklist", 20,
    "З'ясувала, з чим звертається пацієнт, до того як називати ціну чи пропонувати час.",
    ["Запитала, чим може допомогти / що турбує", "Поставила уточнювальні питання (зона, мета, досвід, протипоказання на рівні «чи були процедури»)", "З'ясувала потребу до того, як назвати ціну чи час"]),
  def("matching", "Підбір фахівця, послуги та дати", "checklist", 30,
    "Підібрала під запит конкретного лікаря або послугу і домовилась про дату й час.",
    ["Запропонувала конкретного лікаря або послугу під запит", "Запропонувала конкретні варіанти часу (краще два на вибір)", "Узгодила дату і час"]),
  def("recap", "Підсумок домовленості", "checklist", 40,
    "Повний підсумок: ім'я пацієнта, лікар (повне ім'я), дата, час, адреса.",
    ["Уточнила ім'я пацієнта", "Назвала лікаря / послугу", "Повторила дату і час", "Нагадала адресу або як дістатися", "Повідомила, що взяти / як підготуватися (якщо доречно)"]),
  def("value", "Презентація цінності", "judged", 50,
    "Пояснила, що дає процедура, що входить у вартість і чому саме GENEVITY (лікар, апаратура, підхід), а не лише назвала ціну."),
  def("objections", "Робота із запереченнями", "judged", 60,
    "Кожне заперечення (ціна, «я подумаю», «передзвоню», немає зручного часу) почула, уточнила і відповіла аргументом або альтернативою."),
  def("next_step", "Наступний крок", "judged", 70,
    "Якщо запису немає: домовилась про конкретний наступний крок (час передзвону, інформація в месенджер, утримане вікно)."),
  def("safety", "Медична безпека", "redflag", 80,
    "Червоні прапорці: діагноз або призначення по телефону, неправильна реакція на тривожні симптоми, порушення конфіденційності, гарантії результату."),
];

const DEFAULT_BY_KEY = new Map(DEFAULT_CRITERIA.map((c) => [c.key, c]));

function rowToDef(r: Record<string, unknown>): CriterionDef {
  const key = String(r.key);
  return {
    key,
    title: String(r.title),
    description: (r.description as string | null) ?? "",
    kind: r.kind as CriterionKind,
    steps: DEFAULT_BY_KEY.get(key)?.steps ?? [],
    sortOrder: Number(r.sort_order ?? 0),
    active: Boolean(r.active),
    weights: (r.weights as Partial<Record<CallType, number>> | null) ?? {},
  };
}

export async function seedDefaultCriteria(): Promise<void> {
  for (const c of DEFAULT_CRITERIA) {
    await sql`
      INSERT INTO call_criteria (key, title, description, kind, sort_order, active, weights)
      VALUES (${c.key}, ${c.title}, ${c.description}, ${c.kind}, ${c.sortOrder}, ${c.active}, ${JSON.stringify(c.weights)}::jsonb)
      ON CONFLICT (key) DO NOTHING`;
  }
}

/** All criteria (active and inactive), ordered. Seeds the defaults when the table is empty. */
export async function loadCriteria(): Promise<CriterionDef[]> {
  let rows = await sql`SELECT key, title, description, kind, sort_order, active, weights FROM call_criteria ORDER BY sort_order, key`;
  if (rows.length === 0) {
    await seedDefaultCriteria();
    rows = await sql`SELECT key, title, description, kind, sort_order, active, weights FROM call_criteria ORDER BY sort_order, key`;
  }
  return rows.map(rowToDef);
}

/** Weights for one call type, keyed by criterion key (active criteria only). */
export function weightsForType(criteria: CriterionDef[], type: CallType): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of criteria) if (c.active) out[c.key] = c.weights[type] ?? 0;
  return out;
}

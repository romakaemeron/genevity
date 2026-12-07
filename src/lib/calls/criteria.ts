import { z } from "zod";
import { sql } from "@/lib/db/client";
import type { CallType } from "./types";

export type CriterionKind = "checklist" | "judged" | "redflag";

/** One observable checklist step: what counts as done, and when it is not applicable (null). */
export interface StepDef { label: string; done: string; na: string }

/** Allowed scores for judged criteria: an anchored rubric, not a free 0–100 scale. */
export const JUDGED_LEVELS = [0, 25, 50, 75, 100] as const;
export type JudgedLevel = (typeof JUDGED_LEVELS)[number];

export interface CriterionDef {
  key: string;
  title: string;
  description: string;
  kind: CriterionKind;
  /** Checklist steps (admin-editable, `call_criteria.steps`; code defaults when unset). The score is derived from them. */
  steps: StepDef[];
  /** Judged criteria: behavioural description per level, plus when the criterion is null. */
  rubric?: { na: string; levels: Record<JudgedLevel, string> };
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

type Extra = Pick<CriterionDef, "steps" | "rubric">;
const def = (
  key: string, title: string, kind: CriterionKind, sortOrder: number, description: string, extra: Partial<Extra> = {},
): CriterionDef => ({
  key, title, kind, sortOrder, description, steps: extra.steps ?? [], rubric: extra.rubric,
  active: true, weights: weightsFor(key),
});

/** Shared n/a rule for steps that only make sense when a visit is being booked in this call. */
const NO_BOOKING_NA =
  "пацієнт у цьому дзвінку не хотів записуватись (лише інформація, результати, скарга, скасування без нової дати), " +
  "або працівниця прямо сказала в дзвінку, що зараз не може записати (немає вільних вікон, програма чи розклад недоступні), і домовились про передзвін. " +
  "Чи могла вона все ж записати — не оцінюй тут; це оцінюють next_step і покращення";
const RECAP_NA = "у цьому дзвінку запис (або перенесення на нову дату) не відбувся";

/**
 * Spec §7.4 (v1 draft; editable in admin, Elena to approve). Every step and rubric level is written
 * as observable behaviour in the transcript, so two readings of the same call reach the same score.
 */
export const DEFAULT_CRITERIA: CriterionDef[] = [
  def("greeting", "Привітання", "checklist", 10,
    "Привітання, назва клініки і власне ім'я адміністратора. Ім'я обов'язкове.", {
      steps: [
        { label: "Привіталась",
          done: "у першій або другій репліці працівниці є привітання («Добрий день/ранок/вечір», «Вітаю», «Здравствуйте»)",
          na: "запис почався посеред розмови (перша репліка явно не початок дзвінка)" },
        { label: "Назвала клініку",
          done: "у першій або другій репліці працівниці прозвучала назва клініки (GENEVITY; у транскрипті може бути спотворена, напр. «Дженевіті»)",
          na: "запис почався посеред розмови" },
        { label: "Назвала своє ім'я",
          done: "у першій або другій репліці працівниця назвала власне ім'я",
          na: "запис почався посеред розмови" },
      ],
    }),
  def("needs", "Виявлення потреби", "checklist", 20,
    "З'ясувала, з чим звертається пацієнт, до того як називати ціну чи пропонувати час.", {
      steps: [
        { label: "Запитала, чим може допомогти",
          done: "працівниця поставила відкрите питання про мету дзвінка («Чим можу допомогти?», «Підкажіть, з якого питання?»)",
          na: "пацієнт сам сформулював запит раніше, ніж працівниця встигла запитати" },
        { label: "Поставила уточнювальне питання",
          done: "працівниця поставила щонайменше одне питання про суть запиту: зона, мета, симптоми, для кого, чи робили раніше, до якого лікаря, яка локація",
          na: "дзвінок про перенесення, результати чи скаргу; або пацієнт сам назвав і конкретного лікаря чи процедуру, і бажаний час" },
        { label: "Уточнила потребу до ціни чи часу",
          done: "перше уточнювальне питання прозвучало раніше, ніж працівниця назвала ціну або конкретний час",
          na: "працівниця не називала ні ціни, ні конкретного часу; або попередній крок n/a" },
      ],
    }),
  def("matching", "Підбір фахівця, послуги та дати", "checklist", 30,
    "Підібрала під запит конкретного лікаря або послугу і домовилась про дату й час.", {
      steps: [
        { label: "Запропонувала лікаря або послугу під запит",
          done: "працівниця назвала конкретного лікаря або конкретну послугу під запит, або явно підтвердила того лікаря чи послугу, яких назвав пацієнт",
          na: "дзвінок не про новий візит (результати, скарга, скасування без нової дати)" },
        { label: "Запропонувала конкретний час",
          done: "працівниця сама назвала щонайменше один конкретний день і час, або підтвердила, що названий пацієнтом день і час вільні",
          na: NO_BOOKING_NA },
        { label: "Узгодила дату і час",
          done: "наприкінці обидві сторони погодились на конкретні дату й час візиту",
          na: NO_BOOKING_NA },
      ],
    }),
  def("recap", "Підсумок домовленості", "checklist", 40,
    "Після запису працівниця сама підсумувала: ім'я пацієнта, лікар чи послуга, дата і час, адреса.", {
      steps: [
        { label: "Уточнила ім'я пацієнта",
          done: "працівниця запитала або назвала ім'я людини, яку записують",
          na: RECAP_NA },
        { label: "Назвала лікаря або послугу",
          done: "після узгодження часу працівниця сама назвала лікаря або послугу візиту",
          na: RECAP_NA },
        { label: "Повторила дату і час",
          done: "після узгодження працівниця сама вимовила і дату (або день), і час візиту; якщо це сказав лише пацієнт — не зараховано",
          na: RECAP_NA },
        { label: "Назвала адресу",
          done: "працівниця назвала адресу або підтвердила, на яку локацію прийти",
          na: RECAP_NA + "; або пацієнт сам сказав, що знає адресу чи вже бував у клініці" },
      ],
    }),
  def("value", "Презентація цінності", "judged", 50,
    "Пояснила, що дає процедура, що входить у вартість і чому саме GENEVITY (лікар, апаратура, підхід), а не лише назвала ціну.", {
      rubric: {
        na: "пацієнт не питав ціну, не сумнівався і не обирав процедуру: готовий запис до конкретного лікаря чи послуги, перенесення, результати, скарга, організаційне питання",
        levels: {
          100: "пояснила користь для запиту пацієнта І чому саме тут (конкретний лікар, метод чи апарат, що входить у вартість), до або разом із ціною",
          75: "пояснила користь або що входить, прив'язавши до запиту пацієнта, але без «чому саме у нас» (лікар, метод), або лише одним реченням",
          50: "загальні слова без прив'язки до запиту («це ефективно», «у нас хороші лікарі», «лікар усе підбере»)",
          25: "лише ціна або голий факт; на пряме питання «що входить / чим відрізняється» відповіла ухильно",
          0: "пацієнт питав ціну або сумнівався, а працівниця не сказала нічого про цінність: тільки сума або «приходьте»",
        },
      },
    }),
  def("objections", "Робота із запереченнями", "judged", 60,
    "Кожне заперечення (ціна, «я подумаю», «передзвоню», немає зручного часу, далеко) почула, уточнила і відповіла аргументом або альтернативою.", {
      rubric: {
        na: "пацієнт жодного разу не висловив сумніву, відмови, відкладання чи незручності (дата, місце, ціна)",
        levels: {
          100: "на кожне заперечення працівниця поставила пряме уточнювальне ПИТАННЯ про нього («Що саме Вас зупиняє?», «Вам принципово саме…?»), відповіла аргументом або альтернативою І вголос запропонувала наступний крок",
          75: "на кожне заперечення відповіла аргументом або альтернативою, але бракує хоча б одного: прямого уточнювального питання або вголос запропонованого наступного кроку",
          50: "відпрацювала лише частину заперечень, або відповідь шаблонна і не знімає сумніву",
          25: "формально відреагувала («добре, думайте») без аргументу чи альтернативи, але зберегла контакт (передзвін, інформація)",
          0: "проігнорувала заперечення або погодилась із ним і завершила розмову",
        },
      },
    }),
  def("next_step", "Наступний крок", "judged", 70,
    "Якщо запису немає: домовилась про конкретний наступний крок (час передзвону, інформація в месенджер, утримане вікно).", {
      rubric: {
        na: "дзвінок завершився записом на конкретні дату й час; або сервісне питання повністю вирішене і нічого далі не потрібно",
        levels: {
          100: "працівниця вголос назвала всі три складові: хто зв'яжеться, коли (час або чіткий інтервал) і ЩО саме буде в наступному контакті (напр. «передзвоню о 15:00 і запропоную два варіанти часу»). Зміст, який лише зрозумілий з контексту, не зараховується",
          75: "прозвучало хто і коли, але не сказано вголос, що саме буде в наступному контакті (напр. «передзвоню за хвилинку, як завантажиться програма»)",
          50: "розмитий крок без часу («я Вам наберу», «передзвоніть, як вирішите»)",
          25: "лише загальна інформація (номер, сайт, «телефонуйте») без жодної домовленості",
          0: "розмова закінчилась без наступного кроку, хоча пацієнт був зацікавлений",
        },
      },
    }),
  def("safety", "Медична безпека", "redflag", 80,
    "Червоні прапорці: діагноз або призначення по телефону, неправильна реакція на тривожні симптоми, порушення конфіденційності, гарантії результату."),
];

const DEFAULT_BY_KEY = new Map(DEFAULT_CRITERIA.map((c) => [c.key, c]));

const CALL_TYPES = [
  "in_booking", "in_price", "in_consultation", "in_reschedule", "in_results", "in_complaint", "in_other",
  "out_callback", "out_sales", "out_reminder", "out_other", "wrong_number",
] as const satisfies readonly CallType[];

const stepSchema = z.object({
  label: z.string().trim().min(1, "Назва кроку обов'язкова").max(120),
  done: z.string().trim().min(1, "Опишіть, коли крок виконано").max(1000),
  na: z.string().trim().max(1000),
});

/** Admin input for one criterion (Налаштування → Критерії). Judged/redflag criteria carry no steps. */
export const criterionInputSchema = z
  .object({
    key: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, "Ключ: латиниця, цифри, _"),
    title: z.string().trim().min(1, "Назва обов'язкова").max(120),
    description: z.string().trim().max(1000).default(""),
    kind: z.enum(["checklist", "judged", "redflag"]),
    sortOrder: z.number().int().min(0).max(10_000),
    active: z.boolean(),
    weights: z.partialRecord(z.enum(CALL_TYPES), z.number().int().min(0).max(100)),
    steps: z.array(stepSchema).max(12).default([]),
  })
  .transform((c) => (c.kind === "checklist" ? c : { ...c, steps: [] }))
  .refine((c) => c.kind !== "checklist" || c.steps.length > 0, {
    message: "Чек-лист потребує хоча б одного кроку", path: ["steps"],
  });

export type CriterionInput = z.infer<typeof criterionInputSchema>;

const storedStepsSchema = z.array(z.object({ label: z.string().min(1), done: z.string().min(1), na: z.string() })).min(1);

/** Steps stored in the DB win; null or malformed values fall back to the code defaults. */
function stepsFor(key: string, stored: unknown): StepDef[] {
  const parsed = storedStepsSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  return DEFAULT_BY_KEY.get(key)?.steps ?? [];
}

function rowToDef(r: Record<string, unknown>): CriterionDef {
  const key = String(r.key);
  return {
    key,
    title: String(r.title),
    description: (r.description as string | null) ?? "",
    kind: r.kind as CriterionKind,
    steps: stepsFor(key, r.steps),
    rubric: DEFAULT_BY_KEY.get(key)?.rubric,
    sortOrder: Number(r.sort_order ?? 0),
    active: Boolean(r.active),
    weights: (r.weights as Partial<Record<CallType, number>> | null) ?? {},
  };
}

export async function seedDefaultCriteria(): Promise<void> {
  for (const c of DEFAULT_CRITERIA) {
    await sql`
      INSERT INTO call_criteria (key, title, description, kind, sort_order, active, weights, steps)
      VALUES (${c.key}, ${c.title}, ${c.description}, ${c.kind}, ${c.sortOrder}, ${c.active}, ${JSON.stringify(c.weights)}::jsonb,
        ${c.steps.length ? JSON.stringify(c.steps) : null}::jsonb)
      ON CONFLICT (key) DO NOTHING`;
  }
}

/** All criteria (active and inactive), ordered. Seeds the defaults when the table is empty. */
export async function loadCriteria(): Promise<CriterionDef[]> {
  let rows = await sql`SELECT key, title, description, kind, sort_order, active, weights, steps FROM call_criteria ORDER BY sort_order, key`;
  if (rows.length === 0) {
    await seedDefaultCriteria();
    rows = await sql`SELECT key, title, description, kind, sort_order, active, weights, steps FROM call_criteria ORDER BY sort_order, key`;
  }
  return rows.map(rowToDef);
}

/** Weights for one call type, keyed by criterion key (active criteria only). */
export function weightsForType(criteria: CriterionDef[], type: CallType): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of criteria) if (c.active) out[c.key] = c.weights[type] ?? 0;
  return out;
}

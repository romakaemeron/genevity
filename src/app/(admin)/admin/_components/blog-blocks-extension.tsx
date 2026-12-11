"use client";

/**
 * ТЗ #23 §2–3 — Tiptap nodes for the in-article conversion blocks: a
 * "recommended services" grid and a CTA (popup button, inline form or
 * promotion banner). See @/lib/blog-blocks for the stored markup and the
 * public renderer.
 *
 * Each block is an atom: in the editor it shows as a summary card with
 * Edit / Delete, and its settings open in a dialog. A freshly inserted block
 * opens the dialog straight away; cancelling that first dialog removes it, so
 * no empty block is left behind.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type Editor, type ReactNodeViewProps } from "@tiptap/react";
import { LayoutGrid, Megaphone, Pencil, Trash2, X } from "lucide-react";
import { MultiPicker, type PickerOption } from "./multi-picker";
import { splitCsv, CTA_VARIANTS, type CtaVariant } from "@/lib/blog-blocks";

export interface BlogBlockOptions {
  services: PickerOption[];
  promotions: { id: string; label: string; active: boolean }[];
}

export const SERVICES_NODE = "blogServices";
export const CTA_NODE = "blogCta";

/* ── Attribute helpers ──────────────────────────────────────────────────── */

/** A data-* attribute that is omitted from the HTML when empty. */
function dataAttr(key: string, name: string) {
  return {
    default: "",
    parseHTML: (el: HTMLElement) => el.getAttribute(name) ?? "",
    renderHTML: (attrs: Record<string, unknown>) => {
      const v = String(attrs[key] ?? "");
      return v ? { [name]: v } : {};
    },
  };
}

/**
 * Editor-only flag on a just-inserted block: never written to HTML, so a
 * reloaded article never auto-opens dialogs.
 */
const freshAttr = {
  default: false,
  parseHTML: () => false,
  renderHTML: () => ({}),
};

/* ── Nodes ──────────────────────────────────────────────────────────────── */

export function createBlogBlockNodes(options: BlogBlockOptions) {
  const ServicesNode = Node.create<BlogBlockOptions>({
    name: SERVICES_NODE,
    group: "block",
    atom: true,
    draggable: true,
    selectable: true,
    addOptions: () => options,
    addAttributes: () => ({
      services: dataAttr("services", "data-services"),
      heading: dataAttr("heading", "data-heading"),
      fresh: freshAttr,
    }),
    parseHTML: () => [{ tag: 'div[data-blog-block="services"]' }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes({ "data-blog-block": "services" }, HTMLAttributes)],
    addNodeView: () => ReactNodeViewRenderer(ServicesView),
  });

  const CtaNode = Node.create<BlogBlockOptions>({
    name: CTA_NODE,
    group: "block",
    atom: true,
    draggable: true,
    selectable: true,
    addOptions: () => options,
    addAttributes: () => ({
      variant: {
        default: "button",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-variant") || "button",
        renderHTML: (attrs: Record<string, unknown>) => ({ "data-variant": String(attrs.variant || "button") }),
      },
      heading: dataAttr("heading", "data-heading"),
      text: dataAttr("text", "data-text"),
      button: dataAttr("button", "data-button"),
      promo: dataAttr("promo", "data-promo"),
      fresh: freshAttr,
    }),
    parseHTML: () => [{ tag: 'div[data-blog-block="cta"]' }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes({ "data-blog-block": "cta" }, HTMLAttributes)],
    addNodeView: () => ReactNodeViewRenderer(CtaView),
  });

  return [ServicesNode, CtaNode];
}

/**
 * Insert a block as a top-level sibling after the block holding the cursor
 * (never inside a list or quote, where the public renderer could not split
 * the HTML cleanly). An empty paragraph at the cursor — e.g. the one left
 * after a slash command — is replaced instead.
 */
export function insertBlogBlock(editor: Editor, type: typeof SERVICES_NODE | typeof CTA_NODE): boolean {
  const { $from } = editor.state.selection;
  const node = { type, attrs: { fresh: true } };
  if ($from.depth === 0) return editor.chain().focus().insertContentAt($from.pos, node).run();
  const top = $from.node(1);
  const range = top.type.name === "paragraph" && top.content.size === 0
    ? { from: $from.before(1), to: $from.after(1) }
    : $from.after(1);
  return editor.chain().focus().insertContentAt(range, node).run();
}

/* ── Shared UI ──────────────────────────────────────────────────────────── */

const inputCls =
  "w-full px-3 py-2 rounded-lg bg-white border border-line text-sm outline-none focus:border-main focus:ring-1 focus:ring-main/20 placeholder:text-black-30";
const labelCls = "block text-xs font-semibold text-muted uppercase tracking-wider mb-1.5";

function Dialog({ title, onCancel, onSave, saveDisabled, children }: {
  title: string; onCancel: () => void; onSave: () => void; saveDisabled?: boolean; children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  // Portalled out of the editor DOM so ProseMirror never sees these inputs'
  // keystrokes; stopPropagation keeps them from the editor's React handlers too.
  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <p className="text-sm font-semibold">{title}</p>
          <button type="button" onClick={onCancel} className="text-black-40 hover:text-black"><X size={16} /></button>
        </div>
        <div className="flex flex-col gap-4 p-5">{children}</div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5">
          <button type="button" onClick={onCancel} className="px-4 py-2 text-sm rounded-lg hover:bg-champagne-dark">Скасувати</button>
          <button
            type="button"
            onClick={onSave}
            disabled={saveDisabled}
            className="px-4 py-2 text-sm rounded-lg bg-main text-white disabled:opacity-40"
          >
            Зберегти
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function BlockCard({ icon, title, summary, selected, onEdit, onDelete }: {
  icon: React.ReactNode; title: string; summary: React.ReactNode; selected: boolean; onEdit: () => void; onDelete: () => void;
}) {
  return (
    <div
      data-drag-handle
      className={`my-4 flex items-start gap-3 rounded-xl border-2 border-dashed bg-white px-4 py-3 select-none ${selected ? "border-main" : "border-main/30"}`}
    >
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-main/10 text-main">{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-main">{title}</p>
        <div className="mt-0.5 text-sm text-black-70">{summary}</div>
      </div>
      <button type="button" title="Налаштувати" onClick={onEdit} className="rounded-lg p-1.5 text-black-50 hover:bg-champagne-dark hover:text-black"><Pencil size={14} /></button>
      <button type="button" title="Видалити блок" onClick={onDelete} className="rounded-lg p-1.5 text-red-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button>
    </div>
  );
}

/* ── Services block ─────────────────────────────────────────────────────── */

function ServicesView({ node, updateAttributes, deleteNode, extension, selected }: ReactNodeViewProps) {
  const opts = extension.options as BlogBlockOptions;
  const saved = splitCsv(node.attrs.services as string);
  const [open, setOpen] = useState(Boolean(node.attrs.fresh));
  const [slugs, setSlugs] = useState<string[]>(saved);
  const [heading, setHeading] = useState(String(node.attrs.heading ?? ""));

  const edit = () => { setSlugs(saved); setHeading(String(node.attrs.heading ?? "")); setOpen(true); };
  const cancel = () => {
    setOpen(false);
    if (node.attrs.fresh) { if (saved.length) updateAttributes({ fresh: false }); else deleteNode(); }
  };
  const save = () => {
    updateAttributes({ services: slugs.join(","), heading: heading.trim(), fresh: false });
    setOpen(false);
  };

  const titles = saved.map((s) => opts.services.find((o) => o.id === s)?.label ?? `${s} (не знайдено)`);

  return (
    <NodeViewWrapper contentEditable={false}>
      <BlockCard
        icon={<LayoutGrid size={15} />}
        title={`Блок послуг${node.attrs.heading ? ` · ${node.attrs.heading}` : ""}`}
        summary={titles.length ? titles.join(" · ") : <span className="text-black-40">Послуги не вибрано — блок не показується</span>}
        selected={selected}
        onEdit={edit}
        onDelete={deleteNode}
      />
      {open && (
        <Dialog title="Блок «Рекомендовані процедури»" onCancel={cancel} onSave={save} saveDisabled={!slugs.length}>
          <MultiPicker label="Послуги" options={opts.services} value={slugs} onChange={setSlugs} />
          <div>
            <label className={labelCls}>Заголовок блоку (необов&apos;язково)</label>
            <input value={heading} onChange={(e) => setHeading(e.target.value)} placeholder="Рекомендовані процедури" className={inputCls} />
          </div>
          <p className="text-[11px] text-black-40 leading-relaxed">
            Картки з фото, назвою та ціною «від». Порожній заголовок — стандартний текст мовою сторінки.
          </p>
        </Dialog>
      )}
    </NodeViewWrapper>
  );
}

/* ── CTA block ──────────────────────────────────────────────────────────── */

const VARIANT_LABEL: Record<CtaVariant, { title: string; hint: string }> = {
  button: { title: "Кнопка з формою (popup)", hint: "Смуга з текстом і кнопкою, що відкриває форму запису." },
  form: { title: "Форма запису в статті", hint: "Блок з заголовком і вбудованою формою — без додаткового кліку." },
  promo: { title: "Банер акції", hint: "Акція з розділу «Налаштування → Акції»: фото, знижка, кнопка запису. Зникає сама, коли акція закінчується." },
};

const DEFAULTS: Record<Exclude<CtaVariant, "promo">, { heading: string; text: string; button: string }> = {
  button: { heading: "Запишіться на консультацію до лікаря без черг, у зручний для вас час", text: "", button: "Записатися на прийом" },
  form: { heading: "Залишилися питання?", text: "Залиште контакти — адміністратор зателефонує…", button: "Надіслати" },
};

function CtaView({ node, updateAttributes, deleteNode, extension, selected }: ReactNodeViewProps) {
  const opts = extension.options as BlogBlockOptions;
  const a = node.attrs as { variant: CtaVariant; heading: string; text: string; button: string; promo: string; fresh: boolean };
  const [open, setOpen] = useState(Boolean(a.fresh));
  const [draft, setDraft] = useState(a);

  const edit = () => { setDraft(a); setOpen(true); };
  const cancel = () => {
    setOpen(false);
    if (a.fresh) deleteNode();
  };
  const save = () => {
    const variant = draft.variant;
    updateAttributes({
      variant,
      heading: variant === "promo" ? "" : draft.heading.trim(),
      text: variant === "promo" ? "" : draft.text.trim(),
      button: variant === "promo" ? "" : draft.button.trim(),
      promo: variant === "promo" ? draft.promo : "",
      fresh: false,
    });
    setOpen(false);
  };
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));

  const promo = opts.promotions.find((p) => p.id === a.promo);
  const summary =
    a.variant === "promo"
      ? promo
        ? <>{promo.label}{!promo.active && <span className="ml-1.5 text-amber-600">(неактивна — не показується)</span>}</>
        : <span className="text-amber-600">Акцію не знайдено — блок не показується</span>
      : a.heading || <span className="text-black-40">{DEFAULTS[a.variant].heading} (стандартний текст)</span>;

  return (
    <NodeViewWrapper contentEditable={false}>
      <BlockCard
        icon={<Megaphone size={15} />}
        title={`CTA · ${VARIANT_LABEL[a.variant]?.title ?? a.variant}`}
        summary={summary}
        selected={selected}
        onEdit={edit}
        onDelete={deleteNode}
      />
      {open && (
        <Dialog
          title="CTA-блок"
          onCancel={cancel}
          onSave={save}
          saveDisabled={draft.variant === "promo" && !draft.promo}
        >
          <div className="flex flex-col gap-2">
            {CTA_VARIANTS.map((v) => (
              <label
                key={v}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 ${draft.variant === v ? "border-main bg-main/5" : "border-line hover:bg-champagne"}`}
              >
                <input type="radio" name="cta-variant" checked={draft.variant === v} onChange={() => set({ variant: v })} className="mt-1 accent-[var(--color-main)]" />
                <span>
                  <span className="block text-sm font-medium">{VARIANT_LABEL[v].title}</span>
                  <span className="block text-[11px] text-black-50">{VARIANT_LABEL[v].hint}</span>
                </span>
              </label>
            ))}
          </div>

          {draft.variant === "promo" ? (
            <div>
              <label className={labelCls}>Акція</label>
              <select value={draft.promo} onChange={(e) => set({ promo: e.target.value })} className={inputCls}>
                <option value="">— виберіть акцію —</option>
                {opts.promotions.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}{p.active ? "" : " (неактивна)"}</option>
                ))}
              </select>
              {!opts.promotions.length && (
                <p className="mt-1.5 text-[11px] text-amber-600">Акцій ще немає — створіть їх у «Налаштування → Акції».</p>
              )}
            </div>
          ) : (
            <>
              <div>
                <label className={labelCls}>Заголовок</label>
                <input value={draft.heading} onChange={(e) => set({ heading: e.target.value })} placeholder={DEFAULTS[draft.variant].heading} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Текст (необов&apos;язково)</label>
                <textarea rows={2} value={draft.text} onChange={(e) => set({ text: e.target.value })} placeholder={DEFAULTS[draft.variant].text} className={`${inputCls} resize-none`} />
              </div>
              <div>
                <label className={labelCls}>{draft.variant === "form" ? "Текст кнопки надсилання" : "Текст кнопки"}</label>
                <input value={draft.button} onChange={(e) => set({ button: e.target.value })} placeholder={DEFAULTS[draft.variant].button} className={inputCls} />
              </div>
              <p className="text-[11px] text-black-40 leading-relaxed">
                Порожні поля — стандартний текст мовою сторінки. Заявки потрапляють у «Заявки» з позначкою джерела «Blog article».
              </p>
            </>
          )}
        </Dialog>
      )}
    </NodeViewWrapper>
  );
}

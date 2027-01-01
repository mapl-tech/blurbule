"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckedForm } from "./EditChecklist";
import { ProductForm, type EditableProduct } from "./StudioForms";
import { PRODUCT_WORDS as PW } from "@/lib/look-editor-words";

/**
 * The buttons under a product in the look editor's Products step: check its link again, Edit, Remove (the user,
 * 2026-12-31: "i shoud have the option to edit what i put not just delete it"). Edit opens the product's own form
 * under it, filled in with what was entered; Save changes or Cancel closes it and puts the focus back on Edit.
 */
export function ProductActions({
  lookId,
  product,
  chapters,
  categories,
  recheck,
  remove,
}: {
  lookId: string;
  product: EditableProduct;
  chapters: { id: string; label: string }[];
  categories: string[];
  /** The link check, when the link isn't verified: the server action and its button's words. */
  recheck: { action: () => Promise<void>; label: string } | null;
  remove: (formData: FormData) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  // Opening the form puts the focus in its first box, so typing carries straight on.
  useEffect(() => {
    if (editing) panelRef.current?.querySelector<HTMLElement>("select, input")?.focus();
  }, [editing]);
  const done = useCallback(() => {
    setEditing(false);
    requestAnimationFrame(() => editRef.current?.focus());
  }, []);

  if (editing) {
    return (
      <section ref={panelRef} aria-label={PW.editHeading(product.brand, product.name)} className="mt-2 rounded-2xl border border-line bg-blush-50 p-4 sm:p-5">
        <ProductForm lookId={lookId} chapters={chapters} categories={categories} product={product} onDone={done} />
      </section>
    );
  }
  return (
    <div className="-ml-3.5 flex flex-wrap gap-1">
      {recheck && (
        <form action={recheck.action}>
          <button className="btn btn-ghost btn-sm">{recheck.label}</button>
        </form>
      )}
      <button
        ref={editRef}
        type="button"
        className="btn btn-ghost btn-sm"
        aria-label={PW.editLabel(product.brand, product.name)}
        onClick={() => setEditing(true)}
      >
        {PW.edit}
      </button>
      <CheckedForm action={remove} act="Remove product">
        <button className="btn btn-ghost btn-sm text-danger" aria-label={PW.removeLabel(product.brand, product.name)}>
          {PW.remove}
        </button>
      </CheckedForm>
    </div>
  );
}

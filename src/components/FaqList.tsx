import Link from "next/link";
import { ChevronDown } from "@/components/icons";
import { faqAnchor, type FaqItem } from "@/lib/faq";

/**
 * Questions as rounded rows that open in place: the whole row is the button. With `anchors`, each row carries an id,
 * so a link to /faq#q-… lands on it (FaqHashOpen opens it). `openFirst` opens the first answer, which shows how the
 * list works.
 */
export function FaqList({ items, anchors, openFirst }: { items: FaqItem[]; anchors?: boolean; openFirst?: boolean }) {
  return (
    <div>
      {items.map((item, i) => (
        <details key={item.id} id={anchors ? faqAnchor(item) : undefined} className="s-faq scroll-mt-24" open={openFirst && i === 0}>
          <summary>
            {item.q}
            <span className="s-faq-chevron" aria-hidden>
              <ChevronDown />
            </span>
          </summary>
          <div className="s-faq-body">
            <p>{item.a}</p>
            {item.link && (
              <Link href={item.link.href} className="s-faq-link">
                {item.link.label}
              </Link>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

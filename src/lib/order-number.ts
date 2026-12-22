/**
 * A payment's order number, as people see it on their receipt, in emails, on their Payments and session pages, and as
 * our team finds it (the user, 2026-12-15: "make sure every transaction has the order number/transaction number
 * recorded, including orders where money is held but not transferred"): the first 8 characters of the payment's id,
 * which every payment has from the moment its checkout opens, a card reserved but never charged included. The whole id,
 * and Stripe's own references, are on its case file. No imports, so pages and emails can both use it.
 */
export const orderNumber = (paymentId: string) => paymentId.slice(0, 8).toUpperCase();

/** SQL, true for a payment (aliased `p`) whose order number, the whole id, or one of Stripe's references is `?1`. */
export const ORDER_SEARCH_SQL = (p = "p") =>
  `(lower(${p}.id) = lower(?1) OR (length(?1) = 8 AND lower(substr(${p}.id, 1, 8)) = lower(?1))
    OR ${p}.provider_ref IN (?1, 'pi:' || ?1, 'cs:' || ?1)
    OR EXISTS (SELECT 1 FROM refunds osr WHERE osr.payment_id = ${p}.id AND osr.provider_ref = ?1))`;

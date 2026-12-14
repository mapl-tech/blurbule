"use client";

/** Prints the page, or saves it as a PDF from the print dialog. */
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="btn btn-ghost">
      {label}
    </button>
  );
}

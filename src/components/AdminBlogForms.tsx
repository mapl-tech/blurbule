"use client";

import { useActionForm } from "./useActionForm";
import { saveBlogPost, type PostFormState } from "@/app/actions/blog";
import {
  saveIssue,
  buildIssueNow,
  deleteSubscriber,
  saveIssueRecipients,
  addIssueItem,
  type IssueState,
  type BuildState,
  type IssuePartState,
} from "@/app/actions/newsletter";
import type { Audience } from "@/lib/newsletter";
import { useActionState, useEffect, useRef, useState } from "react";

type Post = { id: string; title: string; summary: string; tags: string[]; body: string };

/** The editor for one post: its title, summary, topics and Markdown, with what to fix before it can be approved. */
export function BlogPostForm({ post, problems }: { post: Post; problems: string[] }) {
  const [state, onSubmit, pending] = useActionForm<PostFormState, FormData>(saveBlogPost.bind(null, post.id), undefined);
  const shown = state?.problems ?? problems;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <div>
        <label htmlFor="b-title" className="field-label">
          Title
        </label>
        <input id="b-title" name="title" defaultValue={post.title} maxLength={140} className="input" />
      </div>
      <div>
        <label htmlFor="b-summary" className="field-label">
          Summary
        </label>
        <p id="b-summary-hint" className="field-hint !mt-0 mb-2">
          Shown on the blog page, in search results and in the newsletter. Up to 200 characters.
        </p>
        <textarea id="b-summary" name="summary" rows={2} maxLength={200} defaultValue={post.summary} className="input" aria-describedby="b-summary-hint" />
      </div>
      <div>
        <label htmlFor="b-tags" className="field-label">
          Topics
        </label>
        <p id="b-tags-hint" className="field-hint !mt-0 mb-2">
          Separated by commas. They help search engines; they aren’t shown on the page.
        </p>
        <input id="b-tags" name="tags" defaultValue={post.tags.join(", ")} className="input" aria-describedby="b-tags-hint" />
      </div>
      <div>
        <label htmlFor="b-body" className="field-label">
          Post
        </label>
        <p id="b-body-hint" className="field-hint !mt-0 mb-2">
          Markdown: ## for a section, ### for a sub-section, - or 1. for a list, **bold**, [words](link). Cite a source
          as [1], and list each one under ## References at the end, as [1] Who, &ldquo;Title&rdquo;, Publisher, Year.
          followed by its link.
        </p>
        <textarea id="b-body" name="body" rows={28} defaultValue={post.body} className="input font-mono text-[14px] leading-relaxed" aria-describedby="b-body-hint" />
      </div>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <div role="status">
        {shown.length > 0 ? (
          <div className="notice notice-warn">
            <p className="font-semibold">Fix {shown.length === 1 ? "this" : "these"} before approving:</p>
            <ul className="mt-2 list-disc pl-5">
              {shown.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        ) : state?.saved ? (
          <p className="notice notice-success">Saved. Nothing to fix.</p>
        ) : null}
      </div>
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}

/** This month's newsletter: its subject and opening words, while it can still change. */
export function IssueForm({ id, subject, intro }: { id: string; subject: string; intro: string }) {
  const [state, onSubmit, pending] = useActionForm<IssueState, FormData>(saveIssue.bind(null, id), undefined);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <div>
        <label htmlFor="n-subject" className="field-label">
          Subject
        </label>
        <input id="n-subject" name="subject" defaultValue={subject} maxLength={120} className="input" />
      </div>
      <div>
        <label htmlFor="n-intro" className="field-label">
          Opening words
        </label>
        <p id="n-intro-hint" className="field-hint !mt-0 mb-2">
          Before the list of what’s new. A blank line starts a new paragraph.
        </p>
        <textarea id="n-intro" name="intro" rows={4} maxLength={1500} defaultValue={intro} className="input" aria-describedby="n-intro-hint" />
      </div>
      <div role="status">
        {state?.error ? <p className="notice notice-error">{state.error}</p> : state?.saved ? <p className="notice notice-success">Saved.</p> : null}
      </div>
      <button className="btn btn-secondary self-start" disabled={pending}>
        {pending ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}

/** Makes this month's issue for a group by hand, when it wasn't made in the first week, and opens it. */
export function BuildIssueButton({ audience, label }: { audience: Audience; label: string }) {
  const [state, action, pending] = useActionState<BuildState>(buildIssueNow.bind(null, audience), undefined);
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <button className="btn btn-secondary" disabled={pending}>
        {pending ? "Making it…" : `Make this month’s ${label.toLowerCase()} issue now`}
      </button>
      <p role="status" className="text-small text-ink-2">
        {state?.message}
      </p>
    </form>
  );
}

const GROUPS: { id: Audience; label: string; who: string }[] = [
  { id: "learners", label: "Learners", who: "a learner profile" },
  { id: "artists", label: "Artists", who: "an artist profile" },
  { id: "general", label: "General", who: "no profile" },
];

/** Which groups an issue goes to: its own, and any others our team chooses. */
export function IssueRecipientsForm({ id, audience, sendTo, counts }: { id: string; audience: Audience; sendTo: Audience[]; counts: Record<Audience, number> }) {
  const [state, onSubmit, pending] = useActionForm<IssuePartState, FormData>(saveIssueRecipients.bind(null, id), undefined);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <fieldset>
        <legend className="text-small font-semibold text-ink">Who gets it</legend>
        <p className="mt-1 text-small text-ink-2">Subscribers are grouped by the profiles on their account. Someone in two groups gets it once.</p>
        <div className="mt-3 flex flex-col gap-2.5">
          {GROUPS.map((g) => (
            <label key={g.id} className="flex cursor-pointer items-start gap-3 text-small text-ink">
              <input type="checkbox" name="to" value={g.id} defaultChecked={sendTo.includes(g.id)} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
              <span>
                <span className="font-semibold">{g.label}</span>
                {g.id === audience && <span className="text-ink-2"> (written for them)</span>}
                <span className="block text-ink-2">
                  Subscribers with {g.who}: {counts[g.id]} now
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div role="status">
        {state?.error ? <p className="notice notice-error">{state.error}</p> : state?.saved ? <p className="notice notice-success">Saved.</p> : null}
      </div>
      <button className="btn btn-secondary btn-sm self-start" disabled={pending}>
        {pending ? "Saving…" : "Save who gets it"}
      </button>
    </form>
  );
}

/** Our team's own news or tip in an issue: a title, a line about it, and where it links. */
export function AddIssueItemForm({ id }: { id: string }) {
  const [state, onSubmit, pending] = useActionForm<IssuePartState, FormData>(addIssueItem.bind(null, id), undefined);
  const form = useRef<HTMLFormElement>(null);
  // Cleared once it's added, ready for the next one; kept as typed when something's wrong.
  useEffect(() => {
    if (state?.saved) form.current?.reset();
  }, [state]);
  return (
    <form
      ref={form}
      onSubmit={onSubmit}
      className="flex flex-col gap-4 rounded-[16px] border border-line p-4 sm:p-5"
      noValidate
      aria-labelledby="n-add-h"
    >
      <h4 id="n-add-h" className="text-small font-semibold text-ink">
        Add your own news or a tip
      </h4>
      <div>
        <label htmlFor="n-item-title" className="field-label">
          Title
        </label>
        <input id="n-item-title" name="title" maxLength={120} className="input" />
      </div>
      <div>
        <label htmlFor="n-item-text" className="field-label">
          A line about it <span className="font-normal text-ink-2">(optional)</span>
        </label>
        <textarea id="n-item-text" name="text" rows={2} maxLength={400} className="input" />
      </div>
      <div>
        <label htmlFor="n-item-link" className="field-label">
          Link <span className="font-normal text-ink-2">(optional)</span>
        </label>
        <p id="n-item-link-hint" className="field-hint !mt-0 mb-2">
          A page on Blurbule, like /blog, or another site, starting with https://.
        </p>
        <input id="n-item-link" name="link" maxLength={500} className="input" aria-describedby="n-item-link-hint" inputMode="url" />
      </div>
      <div role="status">
        {state?.error ? <p className="notice notice-error">{state.error}</p> : state?.saved ? <p className="notice notice-success">Added.</p> : null}
      </div>
      <button className="btn btn-secondary btn-sm self-start" disabled={pending}>
        {pending ? "Adding…" : "Add it"}
      </button>
    </form>
  );
}

/**
 * Deletes one person's newsletter record when they ask us to (records are kept until then). Two steps, so it can't
 * happen by a slip: open it, tick the box, then delete.
 */
export function DeleteSubscriber({ id, email, subscribed }: { id: string; email: string; subscribed: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(deleteSubscriber.bind(null, id), undefined);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="link text-small" aria-label={`Delete the record for ${email}`}>
        Delete…
      </button>
    );
  }
  return (
    <form action={action} className="ml-auto flex w-64 flex-col gap-2 text-left whitespace-normal">
      <label className="flex cursor-pointer items-start gap-2 text-small text-ink">
        <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
        <span>
          Delete {email} and their dates, because they asked.{subscribed ? " They stop getting the newsletter." : ""} This can’t be undone.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="btn btn-primary btn-sm">
          Delete for good
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm">
          Keep it
        </button>
      </div>
      {state?.error && (
        <p role="alert" className="text-small font-semibold text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}

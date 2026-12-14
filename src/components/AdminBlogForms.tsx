"use client";

import { useActionForm } from "./useActionForm";
import { saveBlogPost, type PostFormState } from "@/app/actions/blog";
import { saveIssue, buildIssueNow, deleteSubscriber, type IssueState, type BuildState } from "@/app/actions/newsletter";
import { useActionState, useState } from "react";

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
          Separated by commas. They help search engines; they aren&apos;t shown on the page.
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
          Before the list of what&apos;s new. A blank line starts a new paragraph.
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

/** Makes this month's issue by hand, when there's something new and it wasn't made in the first week. */
export function BuildIssueButton() {
  const [state, action, pending] = useActionState<BuildState>(buildIssueNow, undefined);
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <button className="btn btn-secondary" disabled={pending}>
        {pending ? "Making it…" : "Make this month's issue now"}
      </button>
      <p role="status" className="text-small text-ink-2">
        {state?.message}
      </p>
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

import { ForgotPasswordForm } from "@/components/AccountForms";

export const metadata = { title: "Reset your password", robots: { index: false } };

export default function ForgotPasswordPage() {
  return (
    <div className="container-page py-12 md:py-20">
      {/* The header keeps its "Find my matches" here too (the user, 2026-12-20: "The button in the hero disappears", about the sign-up page). */}
      <div className="mx-auto w-full max-w-[440px]">
        <h1 className="display display-2 text-ink">Reset your password</h1>
        <p className="mt-3 mb-8 text-body text-ink-2">It happens. Enter the email you signed up with and we’ll send you a link to choose a new password.</p>
        <ForgotPasswordForm />
      </div>
    </div>
  );
}

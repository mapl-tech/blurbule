/**
 * The page the site lock shows (the user, 2026-12-31: "allow to input username and password on live site" → a Blurbule
 * lock page instead of the browser's own pop-up). Plain HTML from the lock itself (src/proxy.ts), so it needs nothing
 * the lock keeps shut: its styles are inline and its one picture is the open /icon.svg. Same username and password as
 * before (SITE_LOCK); a password manager can fill and save them (autocomplete username / current-password).
 */

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function siteLockPage({ next, username = "", wrong = false }: { next: string; username?: string; wrong?: boolean }) {
  const err = wrong ? `<p class="err" id="lock-err" role="alert">That username or password isn’t right. Try again.</p>` : "";
  const invalid = wrong ? ` aria-invalid="true" aria-describedby="lock-err"` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#fff8f1">
<title>Blurbule is almost ready</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body {
    margin: 0; min-height: 100vh; min-height: 100svh; display: grid; place-items: center;
    padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left));
    background: #fff8f1; color: #3a1d19;
    font: 16px/1.6 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  main { width: 100%; max-width: 400px; }
  .brand { display: flex; flex-direction: column; align-items: center; gap: 10px; margin: 0 0 28px; font: 700 22px/1.2 Poppins, ui-sans-serif, system-ui, sans-serif; letter-spacing: -0.01em; }
  .brand img { width: 56px; height: 56px; }
  .card { background: #fff; border: 1px solid #fbdccf; border-radius: 24px; padding: 32px 28px; box-shadow: 0 18px 40px -28px rgba(58, 29, 25, 0.35); }
  h1 { margin: 0 0 6px; font: 700 26px/1.25 Poppins, ui-sans-serif, system-ui, sans-serif; letter-spacing: -0.015em; text-align: center; }
  .lead { margin: 0 0 24px; color: #74514a; text-align: center; }
  form { display: flex; flex-direction: column; gap: 20px; margin: 0; }
  label { display: block; margin: 0 0 6px; font-weight: 600; font-size: 15px; }
  .field { position: relative; }
  input[type="text"], input[type="password"] {
    width: 100%; min-height: 48px; padding: 10px 16px; border-radius: 14px; border: 1.5px solid #a3716a; background: #fff;
    font: inherit; font-size: 16px; color: #3a1d19; outline: none; transition: border-color 140ms, box-shadow 140ms;
  }
  #lock-pass { padding-right: 76px; }
  input:focus { border-color: #b4321b; box-shadow: 0 0 0 4px rgba(207, 58, 34, 0.16); }
  input[aria-invalid="true"] { border-color: #b42318; }
  .show {
    position: absolute; right: 4px; bottom: 2px; min-height: 44px; min-width: 64px; padding: 0 12px; border: 0; border-radius: 12px;
    background: transparent; color: #b4321b; font: 600 15px/1 Inter, ui-sans-serif, system-ui, sans-serif; cursor: pointer;
  }
  .show:focus-visible, button[type="submit"]:focus-visible, a:focus-visible { outline: 3px solid #b4321b; outline-offset: 2px; }
  button[type="submit"] {
    min-height: 52px; margin-top: 4px; border: 0; border-radius: 999px; cursor: pointer; color: #fff;
    font: 600 17px/1 Poppins, ui-sans-serif, system-ui, sans-serif; background: linear-gradient(90deg, #cf3a22 0%, #c4155f 100%);
    box-shadow: 0 10px 22px -12px rgba(58, 29, 25, 0.5);
  }
  @media (hover: hover) { button[type="submit"]:hover { background: linear-gradient(90deg, #b12c16 0%, #a60f4f 100%); } }
  button[type="submit"]:active { background: linear-gradient(90deg, #b12c16 0%, #a60f4f 100%); }
  .err { margin: 0; padding: 12px 14px; border-radius: 14px; background: #fdecea; color: #b42318; font-weight: 600; font-size: 15px; }
  .help { margin: 20px 0 0; text-align: center; color: #74514a; font-size: 15px; }
  .help a { color: #b4321b; font-weight: 600; text-underline-offset: 3px; }
  @media (max-width: 420px) { .card { padding: 28px 20px; } h1 { font-size: 24px; } }
  @media (prefers-reduced-motion: reduce) { input { transition: none; } }
</style>
</head>
<body>
<main>
  <p class="brand"><img src="/icon.svg" alt="" width="56" height="56">Blurbule</p>
  <div class="card">
    <h1>Almost ready</h1>
    <p class="lead">Blurbule opens soon. Got the preview login? Pop it in.</p>
    <form method="post" action="/site-lock">
      ${err}
      <input type="hidden" name="next" value="${escape(next)}">
      <div>
        <label for="lock-user">Username</label>
        <input id="lock-user" name="username" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required value="${escape(username)}"${wrong ? "" : " autofocus"}>
      </div>
      <div>
        <label for="lock-pass">Password</label>
        <div class="field">
          <input id="lock-pass" name="password" type="password" autocomplete="current-password" required${invalid}${wrong ? " autofocus" : ""}>
          <button type="button" class="show" aria-controls="lock-pass" aria-label="Show password" hidden>Show</button>
        </div>
      </div>
      <button type="submit">Enter</button>
    </form>
  </div>
  <p class="help">No login yet? <a href="mailto:hello@blurbule.com">hello@blurbule.com</a></p>
</main>
<script>
  (function () {
    var b = document.querySelector(".show"), p = document.getElementById("lock-pass");
    if (!b || !p) return;
    b.hidden = false;
    b.addEventListener("click", function () {
      var show = p.type === "password";
      p.type = show ? "text" : "password";
      b.textContent = show ? "Hide" : "Show";
      b.setAttribute("aria-label", show ? "Hide password" : "Show password");
      p.focus();
    });
  })();
</script>
</body>
</html>`;
}

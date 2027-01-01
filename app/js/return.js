// Twitch sends the browser here after signing in. This hands the login to the app, then forgets it.
(async () => {
  const { hash, search } = location, head = document.querySelector("#head"), text = document.querySelector("#text");
  if (!/access_token=/.test(hash) && !/error=/.test(search)) return;
  history.replaceState(null, "", "/");
  try {
    const r = await fetch("/api/login-return", { method: "POST", headers: { "Content-Type": "application/json", "X-Isaac": "1" }, body: JSON.stringify({ hash, search }) });
    const d = await r.json(); if (!d.ok) throw 0;
    head.textContent = /error=/.test(search) ? "Sign-in cancelled" : "All done"; text.textContent = "Go back to Isaac. You can close this tab.";
  } catch { head.textContent = "Isaac didn't answer"; text.textContent = "Open Isaac, then connect the account again."; }
})();

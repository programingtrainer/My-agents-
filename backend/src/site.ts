export function websiteResponse(): Response {
  const html = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#070b14"><title>MY AGENTS — Account Portal</title>
<style>
:root{color-scheme:dark;--bg:#070b14;--panel:#101b2b;--line:#20344b;--blue:#35c8ff;--muted:#9bb0c6;--white:#f4f8ff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 50% -20%,#12304a 0,transparent 55%),var(--bg);color:var(--white);font:15px system-ui,-apple-system,Segoe UI,sans-serif;min-height:100vh;display:grid;place-items:center;padding:24px}
main{width:min(100%,470px)}.brand{font-size:13px;letter-spacing:.24em;color:var(--blue);font-weight:800}.panel{margin-top:18px;background:rgba(16,27,43,.94);border:1px solid var(--line);border-radius:22px;padding:26px;box-shadow:0 24px 90px #0008}
h1{font-size:27px;margin:8px 0}.sub{color:var(--muted);line-height:1.6;margin:0 0 22px}.field{display:grid;gap:7px;margin:13px 0}label{font-size:13px;color:#c5d5e6}input{width:100%;border:1px solid #30465e;background:#091321;color:white;border-radius:11px;padding:13px;font:inherit;outline:none}input:focus{border-color:var(--blue);box-shadow:0 0 0 3px #35c8ff22}
button,.google{width:100%;border:0;border-radius:11px;padding:13px 15px;font:700 14px system-ui;cursor:pointer;text-align:center;text-decoration:none;display:block;margin-top:12px}
.primary{background:linear-gradient(90deg,#148dd4,#35c8ff);color:#04111d}.secondary,.google{background:#14263a;color:#eaf6ff;border:1px solid #2b4965}.link{background:transparent;color:var(--blue);padding:9px}.hint{font-size:12px;color:var(--muted);line-height:1.5}.error{color:#ff9a9a;min-height:20px;font-size:13px}.hidden{display:none!important}.code{font:700 18px ui-monospace,monospace;letter-spacing:.07em;overflow-wrap:anywhere;background:#07111e;border:1px dashed var(--blue);padding:16px;border-radius:12px;margin:14px 0}.status{padding:12px;border-radius:12px;background:#0b2131;color:#a8dfff;font-size:13px;margin:12px 0}
.top{display:flex;justify-content:space-between;align-items:center;gap:10px}.top button{width:auto;margin:0}.divider{height:1px;background:var(--line);margin:18px 0}
</style></head>
<body><main>
<div class="brand">MY AGENTS / ACCOUNT PORTAL</div>
<section id="auth" class="panel">
<h1 id="heading">Create your account</h1><p class="sub">Create your MY AGENTS account, then generate your personal Boss Passcode.</p>
<a class="google" href="/v1/auth/google/start">Continue with Google</a>
<div class="divider"></div>
<form id="form">
<div class="field"><label for="email">Email address</label><input id="email" type="email" autocomplete="email" required maxlength="254"></div>
<div class="field"><label for="password">Password (at least 12 characters)</label><input id="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></div>
<button class="primary" id="submit" type="submit">Create account</button>
</form>
<button class="link" id="toggle" type="button">Already have an account? Sign in</button>
<div class="error" id="error" role="status"></div>
<p class="hint">Your account is private. Your Boss Passcode is unique and can be used to sign in to the MY AGENTS app.</p>
</section>
<section id="dashboard" class="panel hidden">
<div class="top"><div><div class="brand">PERSONAL WORKSPACE</div><h1>Dashboard</h1></div><button class="secondary" id="logout">Sign out</button></div>
<p class="sub" id="welcome">Your account is ready.</p>
<div class="divider"></div>
<h2 style="font-size:18px">Boss Passcode</h2>
<p class="sub">Create one unique code for your account. You will use it to access the app portals.</p>
<div id="passcodeStatus" class="status">Checking passcode status…</div>
<div id="passcodeResult" class="hidden"><div class="code" id="code"></div><button class="secondary" id="copy" type="button">Copy Passcode</button><p class="hint">Save it somewhere safe. It is shown only once and cannot be displayed again.</p></div>
<button class="primary" id="generate" type="button">Generate my Boss Passcode</button>
<div class="error" id="dashError" role="status"></div>
</section>
</main>
<script>
(function(){
var tokenKey="myagents_portal_token",token=sessionStorage.getItem(tokenKey),register=true;
var auth=document.getElementById("auth"),dash=document.getElementById("dashboard");
function message(id,text){document.getElementById(id).textContent=text||""}
function showDashboard(user){auth.classList.add("hidden");dash.classList.remove("hidden");message("welcome",user.email||"Your account is ready.");loadPasscodeStatus()}
function showAuth(){dash.classList.add("hidden");auth.classList.remove("hidden")}
function saveSession(data){token=data.token;sessionStorage.setItem(tokenKey,token);showDashboard(data.user||{})}
function api(path,method,body){return fetch(path,{method:method,headers:Object.assign({"content-type":"application/json"},token?{"authorization":"Bearer "+token}:{}),body:body?JSON.stringify(body):undefined}).then(function(r){return r.json().then(function(d){if(!r.ok)throw new Error(d.error||"Request failed");return d})})}
function loadPasscodeStatus(){document.getElementById("generate").classList.add("hidden");document.getElementById("passcodeResult").classList.add("hidden");api("/v1/boss-passcode/status","GET").then(function(d){if(d.created){message("passcodeStatus","A Boss Passcode has already been created for this account.");}else{message("passcodeStatus","No Boss Passcode yet. Generate your unique code below.");document.getElementById("generate").classList.remove("hidden")}}).catch(function(e){message("dashError",e.message)})}
document.getElementById("form").addEventListener("submit",function(e){e.preventDefault();message("error","");var email=document.getElementById("email").value.trim(),password=document.getElementById("password").value;var path=register?"/v1/auth/register":"/v1/auth/login";document.getElementById("submit").disabled=true;api(path,"POST",{email:email,password:password}).then(saveSession).catch(function(err){message("error",err.message)}).finally(function(){document.getElementById("submit").disabled=false})});
document.getElementById("toggle").addEventListener("click",function(){register=!register;document.getElementById("heading").textContent=register?"Create your account":"Sign in";document.getElementById("submit").textContent=register?"Create account":"Sign in";document.getElementById("password").autocomplete=register?"new-password":"current-password";document.getElementById("toggle").textContent=register?"Already have an account? Sign in":"New here? Create an account";message("error","")});
document.getElementById("generate").addEventListener("click",function(){this.disabled=true;message("dashError","");api("/v1/boss-passcode","POST",{}).then(function(d){document.getElementById("code").textContent=d.passcode;document.getElementById("passcodeResult").classList.remove("hidden");document.getElementById("generate").classList.add("hidden");message("passcodeStatus",d.warning)}).catch(function(e){message("dashError",e.message);document.getElementById("generate").disabled=false})});
document.getElementById("copy").addEventListener("click",function(){var value=document.getElementById("code").textContent;navigator.clipboard.writeText(value).then(function(){this.textContent="Copied";}.bind(this)).catch(function(){message("dashError","Clipboard access was unavailable. Select and copy the code manually.")})});
document.getElementById("logout").addEventListener("click",function(){api("/v1/auth/logout","POST",{}).catch(function(){}).finally(function(){sessionStorage.removeItem(tokenKey);token=null;showAuth()})});
var hash=location.hash;if(hash.indexOf("#session=")===0){token=decodeURIComponent(hash.slice(9));sessionStorage.setItem(tokenKey,token);history.replaceState(null,"",location.pathname)}
var googleError=new URLSearchParams(location.search).get("google_error");if(googleError){var googleMessages={not_configured:"Google sign-in is not fully configured on the server.",state:"Google sign-in state check failed. Enable cookies and retry in the same browser.",expired:"Google sign-in expired. Please start again.",exchange:"Google rejected the sign-in code. Check the OAuth Client Secret and exact redirect URI in Google Cloud.",profile:"Google did not return a valid account profile. Please retry.",unverified:"The Google account email is not verified.",account_exists:"This email already has an account. Sign in with email and password first.",failed:"The server encountered an error while completing Google sign-in. Check the Worker logs."};message("error",googleMessages[googleError]||("Google sign-in failed ("+googleError+")."));history.replaceState(null,"",location.pathname)}
if(token){api("/v1/auth/me","GET").then(function(d){showDashboard(d.user)}).catch(function(){sessionStorage.removeItem(tokenKey);token=null;showAuth()})}else{showAuth()}
})();
</script></body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY"
    }
  });
}

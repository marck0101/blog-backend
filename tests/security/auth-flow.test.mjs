import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_ORIGIN, api, createAdmin, models, sessionCookie, sign, transporter } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const google = require("../../app/services/google-auth.service");
const { codeAt, currentStep, generateSecret } = require("../../app/utils/totp");
const { seal } = require("../../app/utils/secretBox");
const { FRONTEND_URL } = require("../../app/config/urls");

// Fluxo completo do login do painel (auth.routes + google-auth.service):
// Google, 2º fator (cadastro, verificação, recuperação), sessão, saída e senha.

const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: "cliente-teste.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "segredo-google-teste",
  GOOGLE_REDIRECT_URI: "https://api.exemplo.dev/api/auth/google/callback",
};
const ENV_KEYS = [...Object.keys(GOOGLE_ENV), "GOOGLE_READER_REDIRECT_URI"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const idToken = (claims) => `${b64url({ alg: "RS256" })}.${b64url(claims)}.assinatura`;
const validClaims = (nonce, extra = {}) => ({
  iss: "https://accounts.google.com",
  aud: GOOGLE_ENV.GOOGLE_CLIENT_ID,
  exp: Math.floor(Date.now() / 1000) + 600,
  nonce,
  email_verified: true,
  sub: "google-sub-1",
  email: "Admin@Teste.dev",
  name: "Admin",
  picture: "https://foto",
  ...extra,
});
const googleResponds = (body, ok = true) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok, json: () => Promise.resolve(body) }));

const sha256 = (t) => crypto.createHash("sha256").update(t).digest("hex");
const cookiesOf = (res) => res.headers["set-cookie"] || [];
const hasSession = (res) => cookiesOf(res).some((c) => c.startsWith("admin_session=") && !c.startsWith("admin_session=;"));
const pendingCookie = (user, method = "password") =>
  `admin_pending=${sign({ id: user._id, stage: "mfa", method, v: user.sessionVersion || 0 }, "10m")}`;
const panel = (method, url, cookie) => {
  const req = api()[method](url).set("Origin", PANEL_ORIGIN);
  return cookie ? req.set("Cookie", cookie) : req;
};

/* ================= google-auth.service ================= */

describe("google-auth.service", () => {
  it("isConfigured exige as três variáveis", () => {
    Object.assign(process.env, GOOGLE_ENV);
    expect(google.isConfigured()).toBe(true);
    process.env.GOOGLE_CLIENT_SECRET = "";
    expect(google.isConfigured()).toBe(false);
  });

  it("readerRedirectUri: usa a variável própria ou troca só o caminho da do admin", () => {
    Object.assign(process.env, GOOGLE_ENV);
    delete process.env.GOOGLE_READER_REDIRECT_URI;
    expect(google.readerRedirectUri()).toBe("https://api.exemplo.dev/api/comments/google/callback");
    process.env.GOOGLE_READER_REDIRECT_URI = "https://outro.dev/cb";
    expect(google.readerRedirectUri()).toBe("https://outro.dev/cb");
  });

  it("authorizationUrl leva client, redirect, escopo e um state assinado com o nonce", () => {
    Object.assign(process.env, GOOGLE_ENV);
    const { url, nonce } = google.authorizationUrl({ purpose: "reader-login", redirectUri: "https://r.dev/cb", extra: { back: "/blog/x" } });
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("client_id")).toBe(GOOGLE_ENV.GOOGLE_CLIENT_ID);
    expect(u.searchParams.get("redirect_uri")).toBe("https://r.dev/cb");
    expect(u.searchParams.get("scope")).toBe("openid email profile");
    expect(u.searchParams.get("nonce")).toBe(nonce);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    const payload = google.verifyStatePayload(u.searchParams.get("state"), nonce, "reader-login");
    expect(payload).toMatchObject({ purpose: "reader-login", nonce, back: "/blog/x" });
  });

  it("verifyState recusa outro propósito, nonce diferente ou cookie ausente", () => {
    Object.assign(process.env, GOOGLE_ENV);
    const { url, nonce } = google.authorizationUrl();
    const state = new URL(url).searchParams.get("state");
    expect(google.verifyState(state, nonce)).toBe(nonce);
    expect(() => google.verifyStatePayload(state, nonce, "reader-login")).toThrow("state inválido");
    expect(() => google.verifyState(state, "outro")).toThrow(/outro navegador/);
    expect(() => google.verifyState(state, null)).toThrow(/outro navegador/);
    expect(() => google.verifyState("lixo", nonce)).toThrow();
  });

  describe("exchangeCode", () => {
    beforeEach(() => Object.assign(process.env, GOOGLE_ENV));

    it("troca o code e devolve o perfil com email em minúsculas", async () => {
      googleResponds({ id_token: idToken(validClaims("n1")) });
      const profile = await google.exchangeCode("codigo", "n1");
      expect(profile).toEqual({ sub: "google-sub-1", email: "admin@teste.dev", name: "Admin", picture: "https://foto" });
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe("https://oauth2.googleapis.com/token");
      const body = new URLSearchParams(init.body);
      expect(body.get("code")).toBe("codigo");
      expect(body.get("grant_type")).toBe("authorization_code");
      expect(body.get("redirect_uri")).toBe(GOOGLE_ENV.GOOGLE_REDIRECT_URI);
    });

    it("nome e foto ausentes viram texto vazio", async () => {
      googleResponds({ id_token: idToken(validClaims("n1", { name: undefined, picture: undefined })) });
      const profile = await google.exchangeCode("c", "n1");
      expect(profile.name).toBe("");
      expect(profile.picture).toBe("");
    });

    it("Google recusou: usa a descrição do erro", async () => {
      googleResponds({ error: "invalid_grant", error_description: "Code expirado" }, false);
      await expect(google.exchangeCode("c", "n1")).rejects.toThrow("Code expirado");
      googleResponds({ error: "invalid_grant" }, false);
      await expect(google.exchangeCode("c", "n1")).rejects.toThrow("invalid_grant");
    });

    it("resposta sem JSON ou sem id_token", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.reject(new Error("html")) }));
      await expect(google.exchangeCode("c", "n1")).rejects.toThrow("Google recusou o login");
    });

    it.each([
      ["emissor", { iss: "https://evil.example" }, "Emissor inválido"],
      ["público", { aud: "outro-app" }, "Token de outro aplicativo"],
      ["validade", { exp: Math.floor(Date.now() / 1000) - 10 }, "Token do Google expirado"],
      ["validade ausente", { exp: undefined }, "Token do Google expirado"],
      ["nonce", { nonce: "outro" }, "nonce inválido"],
      ["email não verificado", { email_verified: false }, "Email do Google não verificado"],
    ])("confere %s", async (_, extra, message) => {
      googleResponds({ id_token: idToken(validClaims("n1", extra)) });
      await expect(google.exchangeCode("c", "n1")).rejects.toThrow(message);
    });

    it("id_token sem payload", async () => {
      googleResponds({ id_token: "so-um-pedaco" });
      await expect(google.exchangeCode("c", "n1")).rejects.toThrow("id_token ausente");
    });
  });
});

/* ================= login com Google (rotas) ================= */

describe("GET /api/auth/google/start", () => {
  it("sem configuração volta para o login com erro", async () => {
    for (const k of Object.keys(GOOGLE_ENV)) delete process.env[k];
    const res = await api().get("/api/auth/google/start");
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${FRONTEND_URL}/admin/login?error=google-config`);
  });

  it("configurado: redireciona ao Google e grava o nonce num cookie", async () => {
    Object.assign(process.env, GOOGLE_ENV);
    const res = await api().get("/api/auth/google/start");
    expect(res.status).toBe(302);
    const location = new URL(res.headers.location);
    expect(location.host).toBe("accounts.google.com");
    const nonceCookie = cookiesOf(res).find((c) => c.startsWith("google_oauth_nonce="));
    expect(nonceCookie).toContain(`google_oauth_nonce=${location.searchParams.get("nonce")}`);
    expect(nonceCookie).toMatch(/HttpOnly/i);
  });
});

describe("GET /api/auth/google/callback", () => {
  beforeEach(() => Object.assign(process.env, GOOGLE_ENV));

  // Começa o login de verdade e devolve state + cookie do nonce
  async function startLogin() {
    const res = await api().get("/api/auth/google/start");
    const location = new URL(res.headers.location);
    return { state: location.searchParams.get("state"), nonce: location.searchParams.get("nonce") };
  }
  const callback = (state, nonce, query = "") =>
    api().get(`/api/auth/google/callback?state=${encodeURIComponent(state)}&code=abc${query}`).set("Cookie", `google_oauth_nonce=${nonce}`);
  const redirectParams = (res) => Object.fromEntries(new URL(res.headers.location).searchParams);

  it("usuário recusou no Google", async () => {
    const res = await api().get("/api/auth/google/callback?error=access_denied");
    expect(redirectParams(res)).toEqual({ error: "google-denied" });
  });

  it("primeiro login: vincula o sub, cria só a sessão pendente e pede o cadastro do 2º fator", async () => {
    const user = await createAdmin({ mfa: { enabledAt: null } });
    const { state, nonce } = await startLogin();
    googleResponds({ id_token: idToken(validClaims(nonce)) });

    const res = await callback(state, nonce);
    expect(redirectParams(res)).toEqual({ step: "setup" });
    expect(hasSession(res)).toBe(false);
    expect(cookiesOf(res).some((c) => c.startsWith("admin_pending=") && !c.startsWith("admin_pending=;"))).toBe(true);
    const saved = await models.User.findById(user._id).select("+googleSub");
    expect(saved.googleSub).toBe("google-sub-1");
  });

  it("conta já cadastrada no 2º fator: pede a verificação", async () => {
    await createAdmin({ googleSub: "google-sub-1" });
    const { state, nonce } = await startLogin();
    googleResponds({ id_token: idToken(validClaims(nonce)) });
    expect(redirectParams(await callback(state, nonce))).toEqual({ step: "verify" });
  });

  it("conta Google diferente da vinculada não entra", async () => {
    await createAdmin({ googleSub: "outro-sub" });
    const { state, nonce } = await startLogin();
    googleResponds({ id_token: idToken(validClaims(nonce)) });
    const res = await callback(state, nonce);
    expect(redirectParams(res)).toEqual({ error: "google-account" });
    expect(cookiesOf(res).some((c) => c.startsWith("admin_pending=") && !c.startsWith("admin_pending=;"))).toBe(false);
  });

  it("email sem conta de admin ativa não entra", async () => {
    await createAdmin({ active: false });
    const { state, nonce } = await startLogin();
    googleResponds({ id_token: idToken(validClaims(nonce)) });
    expect(redirectParams(await callback(state, nonce))).toEqual({ error: "google-account" });
  });

  it("nonce do cookie diferente (outro navegador): falha", async () => {
    await createAdmin();
    const { state } = await startLogin();
    const res = await callback(state, "nonce-de-outro-navegador");
    expect(redirectParams(res)).toEqual({ error: "google-failed" });
  });

  it("SKIP_2FA em desenvolvimento local entra direto no painel", async () => {
    const saved = { NODE_ENV: process.env.NODE_ENV, SKIP_2FA: process.env.SKIP_2FA };
    try {
      await createAdmin();
      const { state, nonce } = await startLogin();
      googleResponds({ id_token: idToken(validClaims(nonce)) });
      Object.assign(process.env, { NODE_ENV: "development", SKIP_2FA: "true" });
      const res = await callback(state, nonce);
      expect(res.headers.location).toBe(`${FRONTEND_URL}/admin`);
      expect(hasSession(res)).toBe(true);
    } finally {
      Object.assign(process.env, saved);
    }
  });
});

/* ================= 2º fator ================= */

describe("GET /api/auth/2fa/pending", () => {
  it("sem etapa 1: 401", async () => {
    expect((await api().get("/api/auth/2fa/pending")).status).toBe(401);
  });

  it("mostra método, email e se já cadastrou o app", async () => {
    const user = await createAdmin({ mfa: { enabledAt: null } });
    const res = await api().get("/api/auth/2fa/pending").set("Cookie", pendingCookie(user, "google"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ method: "google", email: "admin@teste.dev", enrolled: false });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("sessão derrubada depois da etapa 1 (versão nova): 401", async () => {
    const user = await createAdmin();
    const cookie = pendingCookie(user);
    await models.User.updateOne({ _id: user._id }, { $inc: { sessionVersion: 1 } });
    expect((await api().get("/api/auth/2fa/pending").set("Cookie", cookie)).status).toBe(401);
  });
});

describe("cadastro do app autenticador (setup + enable)", () => {
  it("setup sem etapa 1: 401; já cadastrado: 409", async () => {
    expect((await panel("post", "/api/auth/2fa/setup")).status).toBe(401);
    const user = await createAdmin();
    expect((await panel("post", "/api/auth/2fa/setup", pendingCookie(user))).status).toBe(409);
  });

  it("setup gera QR code e segredo, guardado criptografado como pendente", async () => {
    const user = await createAdmin({ mfa: { enabledAt: null } });
    const res = await panel("post", "/api/auth/2fa/setup", pendingCookie(user));
    expect(res.status).toBe(200);
    expect(res.body.qr).toMatch(/^data:image\/png;base64,/);
    expect(res.body.secret).toMatch(/^([A-Z2-7]{4} )*[A-Z2-7]{1,4}$/);
    const saved = await models.User.findById(user._id).select("+mfa.pendingSecret");
    expect(saved.mfa.pendingSecret).toMatch(/^v1\./);
    expect(saved.mfa.pendingSecret).not.toContain(res.body.secret.replace(/ /g, ""));
  });

  it("enable sem QR gerado: 400", async () => {
    const user = await createAdmin({ mfa: { enabledAt: null } });
    const res = await panel("post", "/api/auth/2fa/enable", pendingCookie(user)).send({ code: "123456" });
    expect(res.status).toBe(400);
  });

  it("enable com código errado: 401 e nada ativado", async () => {
    const secret = generateSecret();
    const user = await createAdmin({ mfa: { enabledAt: null, pendingSecret: seal(secret) } });
    const wrong = codeAt(secret, currentStep() + 10);
    const res = await panel("post", "/api/auth/2fa/enable", pendingCookie(user)).send({ code: wrong });
    expect(res.status).toBe(401);
    expect((await models.User.findById(user._id)).mfa.enabledAt).toBeNull();
  });

  it("enable com o código atual ativa o 2º fator, entra e devolve 10 códigos de recuperação", async () => {
    const secret = generateSecret();
    const user = await createAdmin({ mfa: { enabledAt: null, pendingSecret: seal(secret) } });
    const res = await panel("post", "/api/auth/2fa/enable", pendingCookie(user)).send({ code: codeAt(secret, currentStep()) });
    expect(res.status).toBe(200);
    expect(hasSession(res)).toBe(true);
    expect(res.body.user).toMatchObject({ email: "admin@teste.dev", role: "admin" });
    expect(res.body.recoveryCodes).toHaveLength(10);
    for (const c of res.body.recoveryCodes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);

    const saved = await models.User.findById(user._id).select("+mfa.secret +mfa.pendingSecret +mfa.recoveryCodes");
    expect(saved.mfa.enabledAt).toBeInstanceOf(Date);
    expect(saved.mfa.secret).toMatch(/^v1\./);
    expect(saved.mfa.pendingSecret).toBeUndefined();
    expect(saved.mfa.recoveryCodes).toEqual(res.body.recoveryCodes.map((c) => sha256(c.replace("-", ""))));
  });

  it("enable já cadastrado: 409", async () => {
    const user = await createAdmin();
    const res = await panel("post", "/api/auth/2fa/enable", pendingCookie(user)).send({ code: "123456" });
    expect(res.status).toBe(409);
  });

  it("segredo que o servidor não consegue abrir: 500 com orientação", async () => {
    const user = await createAdmin({ mfa: { enabledAt: null, pendingSecret: "v1.lixo.lixo.lixo" } });
    const res = await panel("post", "/api/auth/2fa/enable", pendingCookie(user)).send({ code: "123456" });
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/MFA_SECRET_KEY/);
  });
});

describe("POST /api/auth/2fa/verify", () => {
  async function enrolledAdmin(recovery = []) {
    const secret = generateSecret();
    const user = await createAdmin({
      mfa: { enabledAt: new Date(), secret: seal(secret), recoveryCodes: recovery.map((c) => sha256(c.replace("-", ""))) },
    });
    return { user, secret };
  }
  const verify = (user, code) => panel("post", "/api/auth/2fa/verify", pendingCookie(user)).send({ code });

  it("sem etapa 1: 401; sem app cadastrado: 409", async () => {
    expect((await panel("post", "/api/auth/2fa/verify").send({ code: "123456" })).status).toBe(401);
    const user = await createAdmin({ mfa: { enabledAt: null } });
    expect((await verify(user, "123456")).status).toBe(409);
  });

  it("código do app certo entra; o mesmo código não vale duas vezes", async () => {
    const { user, secret } = await enrolledAdmin();
    const code = codeAt(secret, currentStep());
    const first = await verify(user, code);
    expect(first.status).toBe(200);
    expect(hasSession(first)).toBe(true);
    expect(first.body.recoveryCodesLeft).toBeUndefined();

    const replay = await verify(user, code);
    expect(replay.status).toBe(401);
    expect(hasSession(replay)).toBe(false);
  });

  it("código de recuperação vale uma vez, com ou sem traço e maiúsculas", async () => {
    const { user } = await enrolledAdmin(["abcd-efgh", "jkmn-pqrs"]);
    const ok = await verify(user, "ABCDEFGH");
    expect(ok.status).toBe(200);
    expect(ok.body.recoveryCodesLeft).toBe(1);
    expect((await verify(user, "abcd-efgh")).status).toBe(401);
  });

  it("código errado: 401", async () => {
    const { user, secret } = await enrolledAdmin();
    expect((await verify(user, codeAt(secret, currentStep() + 20))).status).toBe(401);
    expect((await verify(user, "nao-existe")).status).toBe(401);
  });

  it("5 códigos errados bloqueiam a 6ª tentativa (429)", async () => {
    const { user, secret } = await enrolledAdmin();
    for (let i = 0; i < 5; i++) await verify(user, "zzzz-zzzz");
    const res = await verify(user, codeAt(secret, currentStep()));
    expect(res.status).toBe(429);
  });
});

/* ================= sessão ================= */

describe("sessão, /me e novos códigos de recuperação", () => {
  it("/session sem login: 200 com user null; logado: dados públicos", async () => {
    const anon = await api().get("/api/auth/session");
    expect(anon.status).toBe(200);
    expect(anon.body).toEqual({ user: null });

    const user = await createAdmin();
    const res = await api().get("/api/auth/session").set("Cookie", sessionCookie(user));
    expect(res.body.user).toEqual({ id: String(user._id), name: "Admin Teste", email: "admin@teste.dev", role: "admin" });
  });

  it("/me mostra a situação de segurança da conta", async () => {
    Object.assign(process.env, GOOGLE_ENV);
    const user = await createAdmin({ googleSub: "sub-x", mfa: { enabledAt: new Date(), recoveryCodes: ["a", "b", "c"] } });
    const res = await api().get("/api/auth/me").set("Cookie", sessionCookie(user));
    expect(res.status).toBe(200);
    expect(res.body.security).toMatchObject({ recoveryCodesLeft: 3, googleLinked: true, googleConfigured: true });
    expect(res.body.security.mfaEnabledAt).toBeTruthy();
  });

  it("recovery-codes: código do app certo troca os códigos; errado não", async () => {
    const secret = generateSecret();
    const user = await createAdmin({ mfa: { enabledAt: new Date(), secret: seal(secret), recoveryCodes: ["velho"] } });
    const cookie = sessionCookie(user);

    const wrong = await panel("post", "/api/auth/2fa/recovery-codes", cookie).send({ code: codeAt(secret, currentStep() + 20) });
    expect(wrong.status).toBe(401);

    const res = await panel("post", "/api/auth/2fa/recovery-codes", cookie).send({ code: codeAt(secret, currentStep()) });
    expect(res.status).toBe(200);
    expect(res.body.recoveryCodes).toHaveLength(10);
    const saved = await models.User.findById(user._id).select("+mfa.recoveryCodes");
    expect(saved.mfa.recoveryCodes).not.toContain("velho");
    expect(saved.mfa.recoveryCodes).toHaveLength(10);
  });

  it("logout derruba todas as sessões (sobe a versão) e apaga os cookies", async () => {
    const user = await createAdmin();
    const cookie = sessionCookie(user);
    const res = await panel("post", "/api/auth/logout", cookie);
    expect(res.status).toBe(204);
    expect(cookiesOf(res).some((c) => c.startsWith("admin_session=;"))).toBe(true);
    expect((await models.User.findById(user._id)).sessionVersion).toBe(1);
    // O mesmo cookie não vale mais
    expect((await api().get("/api/auth/session").set("Cookie", cookie)).body.user).toBeNull();
  });

  it("logout com cookie inválido só apaga os cookies", async () => {
    const res = await panel("post", "/api/auth/logout", "admin_session=lixo");
    expect(res.status).toBe(204);
  });
});

/* ================= senha ================= */

describe("esqueci a senha / redefinir", () => {
  const forgot = (email) => api().post("/api/auth/forgot-password").send({ email });
  const GENERIC = "Se o email existir, um link de redefinição foi enviado";

  it("email desconhecido: mesma resposta, nenhum email enviado", async () => {
    const res = await forgot("ninguem@teste.dev");
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
    expect(transporter.sendMail).not.toHaveBeenCalled();
  });

  it("email conhecido: envia o link e guarda só o hash do token", async () => {
    const user = await createAdmin();
    const res = await forgot("ADMIN@teste.dev");
    expect(res.body.message).toBe(GENERIC);
    expect(transporter.sendMail).toHaveBeenCalledTimes(1);
    const mail = transporter.sendMail.mock.calls[0][0];
    expect(mail.to).toBe("admin@teste.dev");
    const token = mail.html.match(/reset-password\?token=([0-9a-f]{64})/)[1];
    const saved = await models.User.findById(user._id).select("+resetPasswordToken +resetPasswordExpires");
    expect(saved.resetPasswordToken).toBe(sha256(token));
    expect(saved.resetPasswordExpires.getTime()).toBeGreaterThan(Date.now());
  });

  it("6º pedido na mesma hora: 429", async () => {
    for (let i = 0; i < 5; i++) await forgot("x@teste.dev");
    expect((await forgot("x@teste.dev")).status).toBe(429);
  });

  it("redefinir: senha curta 400, token inválido 400, token certo troca a senha e derruba sessões", async () => {
    const user = await createAdmin();
    await forgot("admin@teste.dev");
    const token = transporter.sendMail.mock.calls[0][0].html.match(/token=([0-9a-f]{64})/)[1];
    const reset = (body) => api().post("/api/auth/reset-password").send(body);

    expect((await reset({ token, password: "curta" })).status).toBe(400);
    expect((await reset({ token: "f".repeat(64), password: "senha-nova-longa" })).status).toBe(400);

    const ok = await reset({ token, password: "senha-nova-longa" });
    expect(ok.status).toBe(200);
    const saved = await models.User.findById(user._id).select("+password +resetPasswordToken");
    expect(await bcrypt.compare("senha-nova-longa", saved.password)).toBe(true);
    expect(saved.resetPasswordToken).toBeUndefined();
    expect(saved.sessionVersion).toBe(1);

    // Token já usado não vale de novo
    expect((await reset({ token, password: "outra-senha-longa" })).status).toBe(400);
  });
});

// jwt só para conferir que o state do Google expira em 10 min
describe("state do Google", () => {
  it("expira em 10 minutos", () => {
    Object.assign(process.env, GOOGLE_ENV);
    const { url } = google.authorizationUrl();
    const payload = jwt.decode(new URL(url).searchParams.get("state"));
    expect(payload.exp - payload.iat).toBe(600);
  });
});

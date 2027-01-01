import { KeyRound, Laptop, Lock, Mail, QrCode, RefreshCw, ShieldAlert, Smartphone } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MasterVaultEnvelope } from "../server/types.ts";
import { send } from "./api.ts";

export const GUEST_MODE_STORAGE_KEY = "everloop_guest_mode";
export const GUEST_ACTIVE_SESSION_KEY = "everloop_guest_active";

export function isGuestBrowserSession(): boolean {
  if (typeof window === "undefined") return false;
  return localStorage.getItem(GUEST_MODE_STORAGE_KEY) === "1";
}

export async function wipeGuestBrowserSession(): Promise<void> {
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {}
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
    }
  } catch {}
  try {
    await new Promise<void>((done) => {
      const req = indexedDB.deleteDatabase("everloop");
      const timer = setTimeout(done, 1200);
      req.onsuccess = req.onerror = req.onblocked = () => {
        clearTimeout(timer);
        done();
      };
    });
  } catch {}
  location.replace("/");
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomHex16(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomPin4(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(1000 + (arr[0]! % 9000));
}

interface UnlockedPayload {
  anthropicKey: string;
  githubToken: string;
  geminiKey?: string;
}

async function decryptEcdhEnvelope(
  challengeId: string,
  privateKey: CryptoKey,
  envelope: { epk: string; iv: string; ct: string },
): Promise<UnlockedPayload> {
  const phonePubKey = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(envelope.epk),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: phonePubKey },
    privateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  const enc = new TextEncoder();
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode(challengeId),
      info: enc.encode("everloop-qr-auth-v1"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(envelope.iv) },
    aesKey,
    fromBase64Url(envelope.ct),
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as UnlockedPayload;
  if (!parsed.anthropicKey || !parsed.githubToken) {
    throw new Error("El paquete recibido no incluye tus llaves completas. Vincula tu celular desde tu PC o usa tu Contraseña Maestra.");
  }
  return parsed;
}

async function decryptMasterVaultWeb(env: MasterVaultEnvelope, password: string): Promise<UnlockedPayload> {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey(
    "raw",
    enc.encode(password.trim()),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: fromBase64Url(env.salt),
      iterations: env.iter || 600_000,
      hash: "SHA-256",
    },
    keyMat,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(env.iv) },
      aesKey,
      fromBase64Url(env.ct),
    );
  } catch {
    throw new Error("Contraseña Maestra incorrecta.");
  }
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as UnlockedPayload;
  if (!parsed.anthropicKey || !parsed.githubToken) {
    throw new Error("El respaldo descifrado está incompleto.");
  }
  return parsed;
}

export function RemoteLoginModal({
  onUnlocked,
  onManualKeys,
}: {
  onUnlocked(): Promise<void>;
  onManualKeys(): void;
}) {
  const [tab, setTab] = useState<"qr" | "email" | "master">("qr");
  const [deviceMode, setDeviceMode] = useState<"own" | "guest">("own");
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [pinCode, setPinCode] = useState<string>("----");
  const [secondsLeft, setSecondsLeft] = useState<number>(90);
  const [relayReady, setRelayReady] = useState<boolean | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  // Email 6-digit OTP tab state
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);
  const [maskedEmail, setMaskedEmail] = useState<string>("pj***@gmail.com");
  const [emailSent, setEmailSent] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [otpCode, setOtpCode] = useState("");

  // Master password tab state
  const [masterPass, setMasterPass] = useState("");
  const [fallbackGhToken, setFallbackGhToken] = useState("");
  const [needsFallbackToken, setNeedsFallbackToken] = useState(false);

  const challengeRef = useRef<{ id: string; privKey: CryptoKey; expiresAt: number } | null>(null);

  const applyDevicePersistenceMode = useCallback((mode: "own" | "guest") => {
    if (mode === "guest") {
      localStorage.setItem(GUEST_MODE_STORAGE_KEY, "1");
      sessionStorage.setItem(GUEST_ACTIVE_SESSION_KEY, "1");
    } else {
      localStorage.removeItem(GUEST_MODE_STORAGE_KEY);
      sessionStorage.removeItem(GUEST_ACTIVE_SESSION_KEY);
    }
  }, []);

  const completeUnlock = useCallback(
    async (bundle: UnlockedPayload) => {
      setUnlocking(true);
      setErrorMsg(null);
      setStatusMsg("Restaurando tus canales, misiones y Biblias desde tu bóveda privada...");
      try {
        applyDevicePersistenceMode(deviceMode);
        await send({
          action: "unlock-remote-session",
          anthropicKey: bundle.anthropicKey,
          githubToken: bundle.githubToken,
          ...(bundle.geminiKey ? { geminiKey: bundle.geminiKey } : {}),
        });
        await onUnlocked();
      } catch (e) {
        setErrorMsg((e as Error).message);
        setUnlocking(false);
        setStatusMsg(null);
      }
    },
    [applyDevicePersistenceMode, deviceMode, onUnlocked],
  );

  const generateNewQr = useCallback(async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const check = await fetch("/api/qr-relay?status=1", { headers: { accept: "application/json" } }).catch(() => null);
      if (check && check.ok) {
        const st = (await check.json()) as { configured?: boolean };
        setRelayReady(Boolean(st.configured));
        if (!st.configured) setNeedsFallbackToken(true);
      } else {
        setRelayReady(false);
        setNeedsFallbackToken(true);
      }

      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
      const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
      const pubB64 = toBase64Url(rawPub);
      const id = randomHex16();
      const code = randomPin4();
      const expiresAt = Date.now() + 90_000;

      challengeRef.current = { id, privKey: pair.privateKey, expiresAt };
      setPinCode(code);
      setSecondsLeft(90);

      const qrUrl = `${location.origin}/qr-open.html#id=${id}&pub=${pubB64}&code=${code}&host=${encodeURIComponent(location.host)}`;
      const svg = await QRCode.toString(qrUrl, {
        type: "svg",
        margin: 2,
        width: 224,
        color: { dark: "#141820", light: "#ffffff" },
      });
      setQrSvg(svg);
    } catch (e) {
      setErrorMsg(`No se pudo generar el código QR: ${(e as Error).message}`);
    }
  }, []);

  useEffect(() => {
    void generateNewQr();
    void fetch("/api/email-auth", { headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { configured?: boolean; maskedEmail?: string | null };
        setEmailConfigured(Boolean(data.configured));
        if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
      })
      .catch(() => setEmailConfigured(false));
  }, [generateNewQr]);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const t = setInterval(() => setEmailCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [emailCooldown]);

  const handleSendEmailCode = async () => {
    if (sendingEmail || unlocking || emailCooldown > 0) return;
    setErrorMsg(null);
    setSendingEmail(true);
    setStatusMsg(`Enviando código de 6 dígitos a ${maskedEmail}...`);
    try {
      const res = await fetch("/api/email-auth", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ step: "send" }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        sent?: boolean;
        maskedEmail?: string;
        cooldownSec?: number;
        error?: string;
      };
      if (!res.ok || !data.sent) {
        throw new Error(data.error || `No se pudo enviar el código (HTTP ${res.status}).`);
      }
      if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
      setEmailSent(true);
      setEmailCooldown(data.cooldownSec ?? 45);
      setOtpCode("");
      setStatusMsg(`Código enviado a ${data.maskedEmail ?? maskedEmail}. Revisa tu bandeja principal (vence en 5 min).`);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setStatusMsg(null);
    } finally {
      setSendingEmail(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = otpCode.replace(/\D+/g, "").slice(0, 6);
    if (clean.length !== 6 || unlocking) return;
    setErrorMsg(null);
    setUnlocking(true);
    setStatusMsg("Verificando código de un solo uso...");
    try {
      const res = await fetch("/api/email-auth", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ step: "verify", code: clean }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        bundle?: UnlockedPayload;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.bundle) {
        throw new Error(data.error || "Código inválido.");
      }
      await completeUnlock(data.bundle);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setUnlocking(false);
      setStatusMsg(null);
    }
  };

  // Countdown & polling while on QR tab
  useEffect(() => {
    if (tab !== "qr" || unlocking) return;
    const tick = setInterval(() => {
      const ch = challengeRef.current;
      if (!ch) return;
      const left = Math.max(0, Math.ceil((ch.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
    }, 1000);

    const poll = setInterval(async () => {
      const ch = challengeRef.current;
      if (!ch || Date.now() >= ch.expiresAt || relayReady === false) return;
      try {
        const res = await fetch(`/api/qr-relay?id=${ch.id}`, { headers: { accept: "application/json" } });
        if (!res.ok) return;
        const data = (await res.json()) as {
          pending?: boolean;
          envelope?: { epk: string; iv: string; ct: string };
        };
        if (data.pending === false && data.envelope) {
          challengeRef.current = null;
          const unlocked = await decryptEcdhEnvelope(ch.id, ch.privKey, data.envelope);
          await completeUnlock(unlocked);
        }
      } catch (e) {
        setErrorMsg((e as Error).message);
      }
    }, 2200);

    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [tab, unlocking, relayReady, completeUnlock]);

  const handleMasterUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterPass.trim() || unlocking) return;
    setErrorMsg(null);
    setUnlocking(true);
    setStatusMsg("Verificando Contraseña Maestra en tu navegador...");
    try {
      let envelope: MasterVaultEnvelope | null = null;
      if (!needsFallbackToken) {
        const res = await fetch("/api/qr-relay?vault=1", { headers: { accept: "application/json" } });
        if (res.ok) {
          const data = (await res.json()) as { exists?: boolean; envelope?: MasterVaultEnvelope | null };
          envelope = data.envelope ?? null;
          if (!data.exists) {
            throw new Error("Todavía no has guardado una Contraseña Maestra desde tu PC (Equipo y ajustes › Llaves y tokens).");
          }
        } else {
          setNeedsFallbackToken(true);
        }
      }

      if (!envelope && fallbackGhToken.trim()) {
        const ghRes = await fetch(
          "https://api.github.com/repos/ZorakD/ever-loop-results/contents/mobile/master-vault.enc.json?ref=main",
          {
            headers: {
              authorization: `Bearer ${fallbackGhToken.trim()}`,
              accept: "application/vnd.github+json",
            },
          },
        );
        if (!ghRes.ok) throw new Error("No se encontró el respaldo cifrado con ese token de GitHub.");
        const ghData = (await ghRes.json()) as { content?: string };
        envelope = JSON.parse(atob((ghData.content ?? "").replace(/\s+/g, ""))) as MasterVaultEnvelope;
      }

      if (!envelope) {
        setUnlocking(false);
        setStatusMsg(null);
        setErrorMsg("Ingresa tu token de GitHub de rescate o usa la opción de Llaves manuales.");
        return;
      }

      const bundle = await decryptMasterVaultWeb(envelope, masterPass);
      await completeUnlock(bundle);
    } catch (err) {
      setErrorMsg((err as Error).message);
      setUnlocking(false);
      setStatusMsg(null);
    }
  };

  return (
    <div
      className="remote-auth-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Iniciar sesión en EverLoop Studio"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        display: "grid",
        placeItems: "center",
        padding: 20,
        background: "rgba(9, 12, 18, 0.78)",
        backdropFilter: "blur(12px)",
      }}
    >
      <div
        className="studio-card"
        style={{
          maxWidth: 480,
          width: "100%",
          padding: "24px 24px 22px",
          borderRadius: 22,
          background: "var(--solid)",
          boxShadow: "0 24px 64px rgba(0,0,0,0.6), inset 0 0 0 1px var(--line)",
          display: "grid",
          gap: 16,
        }}
      >
        <div>
          <span className="brand-mark" style={{ fontSize: 11.5 }}>
            <b>OIGA ESTO</b> · <i>ZORAKD</i>
          </span>
          <h2 style={{ margin: "4px 0 4px", fontSize: 22 }}>Entrar a EverLoop Studio</h2>
          <p style={{ margin: 0, color: "var(--soft)", fontSize: 13.5, lineHeight: 1.45 }}>
            Tus llaves e ideas viajan cifradas de extremo a extremo y se restauran en tu navegador sin exponer tu cuenta.
          </p>
        </div>

        {/* Selector de tipo de equipo: propio vs prestado */}
        <div
          role="group"
          aria-label="Tipo de computador"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 6,
            padding: 5,
            borderRadius: 14,
            background: "var(--fill)",
          }}
        >
          <button
            type="button"
            aria-pressed={deviceMode === "own"}
            onClick={() => setDeviceMode("own")}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              padding: "8px 10px",
              borderRadius: 10,
              fontSize: 12.5,
              fontWeight: 620,
              background: deviceMode === "own" ? "var(--ink)" : "transparent",
              color: deviceMode === "own" ? "var(--space)" : "var(--soft)",
            }}
          >
            <Laptop size={14} aria-hidden />
            Mi dispositivo
          </button>
          <button
            type="button"
            aria-pressed={deviceMode === "guest"}
            onClick={() => setDeviceMode("guest")}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              padding: "8px 10px",
              borderRadius: 10,
              fontSize: 12.5,
              fontWeight: 620,
              background: deviceMode === "guest" ? "#e08a3c" : "transparent",
              color: deviceMode === "guest" ? "#161310" : "var(--soft)",
            }}
          >
            <ShieldAlert size={14} aria-hidden />
            Equipo prestado
          </button>
        </div>

        {deviceMode === "guest" && (
          <p className="note" style={{ margin: 0, fontSize: 12.5 }}>
            <b>Modo equipo prestado activo:</b> al cerrar la pestaña o tocar <i>Cerrar sesión y limpiar</i>, se borrarán todas tus ideas y llaves de este navegador.
          </p>
        )}

        {/* Pestañas: QR vs Correo vs Contraseña Maestra */}
        <div className="tabs" style={{ margin: 0 }}>
          <button
            type="button"
            aria-pressed={tab === "qr"}
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
              setTab("qr");
            }}
          >
            <QrCode size={14} aria-hidden style={{ verticalAlign: "-2px", marginRight: 5 }} />
            QR App
          </button>
          <button
            type="button"
            aria-pressed={tab === "email"}
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
              setTab("email");
            }}
          >
            <Mail size={14} aria-hidden style={{ verticalAlign: "-2px", marginRight: 5 }} />
            Código al correo
          </button>
          <button
            type="button"
            aria-pressed={tab === "master"}
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
              setTab("master");
            }}
          >
            <Lock size={14} aria-hidden style={{ verticalAlign: "-2px", marginRight: 5 }} />
            Contraseña
          </button>
        </div>

        {errorMsg && (
          <p className="note" style={{ margin: 0, borderLeft: "3px solid var(--bad)" }}>
            {errorMsg}
          </p>
        )}
        {statusMsg && (
          <p className="note" style={{ margin: 0 }}>
            {statusMsg}
          </p>
        )}

        {tab === "qr" ? (
          <div style={{ display: "grid", gap: 12, textAlign: "center" }}>
            <div
              style={{
                background: "#ffffff",
                padding: 12,
                borderRadius: 16,
                width: 248,
                height: 248,
                margin: "0 auto",
                display: "grid",
                placeItems: "center",
                opacity: secondsLeft === 0 ? 0.25 : 1,
              }}
              dangerouslySetInnerHTML={qrSvg ? { __html: qrSvg } : undefined}
            />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12 }}>
              <span style={{ fontSize: 12.5, color: "var(--soft)" }}>Código en tu celular:</span>
              <b
                style={{
                  fontSize: 19,
                  letterSpacing: "0.18em",
                  padding: "3px 10px",
                  borderRadius: 8,
                  background: "var(--fill-more)",
                  color: "#f2a24c",
                }}
              >
                {pinCode}
              </b>
            </div>
            {secondsLeft > 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--soft)" }}>
                <Smartphone size={14} aria-hidden style={{ verticalAlign: "-2px", marginRight: 5 }} />
                Escanea con la cámara de tu Pixel o desde tu app <b>EverLoop</b> ({secondsLeft} s)
              </p>
            ) : (
              <div className="buttons" style={{ justifyContent: "center" }}>
                <button type="button" className="primary" onClick={() => void generateNewQr()}>
                  <RefreshCw size={14} aria-hidden />
                  Generar nuevo código QR
                </button>
              </div>
            )}
          </div>
        ) : tab === "email" ? (
          emailConfigured === false ? (
            <div style={{ display: "grid", gap: 10 }}>
              <p className="note" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
                Aún no has activado el rescate por correo. Entra una vez con QR o Contraseña Maestra (o desde tu PC principal), abre <b>Equipo y ajustes › Llaves y tokens</b> y pega las 16 letras de tu Contraseña de aplicación de Google.
              </p>
            </div>
          ) : !emailSent ? (
            <div style={{ display: "grid", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--soft)", lineHeight: 1.45 }}>
                Enviaremos un código de 6 dígitos de un solo uso exclusivamente a tu correo autorizado (<b>{maskedEmail}</b>). Así no tienes que abrir tu cuenta de Google en este navegador.
              </p>
              <button
                type="button"
                className="primary wide"
                disabled={sendingEmail || unlocking || emailConfigured === null}
                onClick={() => void handleSendEmailCode()}
              >
                <Mail size={15} aria-hidden />
                {sendingEmail ? "Enviando código a tu Gmail..." : `Enviar código a ${maskedEmail}`}
              </button>
            </div>
          ) : (
            <form className="form" onSubmit={(e) => void handleVerifyEmailCode(e)}>
              <div className="field">
                <label htmlFor="otp-code-input">Código de 6 dígitos enviado a {maskedEmail}</label>
                <input
                  id="otp-code-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  placeholder="000000"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, "").slice(0, 6))}
                  style={{
                    fontSize: 22,
                    letterSpacing: "0.28em",
                    textAlign: "center",
                    fontWeight: 700,
                  }}
                />
              </div>
              <button type="submit" className="primary wide" disabled={unlocking || otpCode.length !== 6}>
                {unlocking ? "Verificando y restaurando..." : "Verificar código y restaurar estudio"}
              </button>
              <div style={{ display: "flex", justifyContent: "center" }}>
                <button
                  type="button"
                  className="plain"
                  style={{ width: "auto", fontSize: 12.5, padding: "4px 10px" }}
                  disabled={sendingEmail || unlocking || emailCooldown > 0}
                  onClick={() => void handleSendEmailCode()}
                >
                  {emailCooldown > 0 ? `Reenviar código (${emailCooldown} s)` : "Enviar otro código"}
                </button>
              </div>
            </form>
          )
        ) : (
          <form className="form" onSubmit={(e) => void handleMasterUnlock(e)}>
            <p style={{ margin: 0, fontSize: 13, color: "var(--soft)", lineHeight: 1.45 }}>
              Respaldo de emergencia por si desinstalaste la app o no tienes tu celular a la mano. Descifra tus llaves localmente con <code>AES-256-GCM</code>.
            </p>
            <div className="field">
              <label htmlFor="master-pass-input">Tu Contraseña Maestra</label>
              <input
                id="master-pass-input"
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder="Escribe tu Contraseña Maestra..."
                value={masterPass}
                onChange={(e) => setMasterPass(e.target.value)}
              />
            </div>
            {needsFallbackToken && (
              <div className="field">
                <label htmlFor="fallback-gh-input">Token de GitHub privado (solo si el relé de Vercel no está activo)</label>
                <input
                  id="fallback-gh-input"
                  type="password"
                  autoComplete="off"
                  placeholder="github_pat_..."
                  value={fallbackGhToken}
                  onChange={(e) => setFallbackGhToken(e.target.value)}
                />
              </div>
            )}
            <button type="submit" className="primary wide" disabled={unlocking || masterPass.trim().length < 8}>
              {unlocking ? "Descifrando y restaurando..." : "Desbloquear y restaurar estudio"}
            </button>
          </form>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingTop: 10,
            borderTop: "1px solid var(--line)",
            fontSize: 12.5,
          }}
        >
          <span style={{ color: "var(--soft)" }}>¿Prefieres pegar tus llaves directo?</span>
          <button type="button" className="plain" style={{ width: "auto", padding: "4px 10px", fontSize: 12.5 }} onClick={onManualKeys}>
            <KeyRound size={13} aria-hidden style={{ marginRight: 5 }} />
            Llaves manuales
          </button>
        </div>
      </div>
    </div>
  );
}

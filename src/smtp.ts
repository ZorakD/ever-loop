import { connect as tlsConnect, type TLSSocket } from "node:tls";

/**
 * Dependency-free implicit-TLS SMTP client (`smtp.gmail.com:465`) for
 * verifying a 16-character Google App Password and dispatching 6-digit
 * one-time recovery codes from the owner's Gmail to the owner's Gmail.
 */

const GMAIL_SMTP_HOST = "smtp.gmail.com";
const GMAIL_SMTP_PORT = 465;
const SMTP_TIMEOUT_MS = 15_000;

export function normalizeGmailAppPassword(raw: string): string {
  const cleaned = raw.replace(/\s+/g, "").trim();
  if (!/^[a-zA-Z0-9]{16}$/.test(cleaned)) {
    throw new Error(
      "La Contraseña de aplicación de Google debe tener exactamente 16 letras (sin símbolos). Genérala en myaccount.google.com/apppasswords.",
    );
  }
  return cleaned;
}

export interface SmtpReply {
  code: number;
  text: string;
}

class SmtpSession {
  private socket: TLSSocket;
  private buffer = "";
  private queue: Array<{ resolve(r: SmtpReply): void; reject(e: Error): void }> = [];
  private currentLines: string[] = [];
  private closedError: Error | null = null;

  constructor(socket: TLSSocket) {
    this.socket = socket;
    socket.setEncoding("utf8");
    socket.setTimeout(SMTP_TIMEOUT_MS, () => {
      this.failAll(new Error("Tiempo de espera agotado al conectar con smtp.gmail.com."));
      socket.destroy();
    });
    socket.on("data", (chunk: string) => this.onData(chunk));
    socket.on("error", (err: Error) => this.failAll(err));
    socket.on("close", () => {
      this.failAll(new Error("La conexión con smtp.gmail.com se cerró antes de completar el envío."));
    });
  }

  private failAll(err: Error): void {
    if (!this.closedError) this.closedError = err;
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(this.closedError);
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    for (;;) {
      const nl = this.buffer.indexOf("\n");
      if (nl < 0) break;
      const line = this.buffer.slice(0, nl).replace(/\r$/, "");
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      this.currentLines.push(line);
      // RFC 5321: intermediate lines have '-' at index 3 (e.g. "250-SIZE ..."); final line has ' ' or end of line.
      if (/^\d{3}(?: |$)/.test(line)) {
        const code = Number(line.slice(0, 3));
        const text = this.currentLines.join("\n");
        this.currentLines = [];
        const waiter = this.queue.shift();
        if (waiter) waiter.resolve({ code, text });
      }
    }
  }

  readReply(): Promise<SmtpReply> {
    if (this.closedError) return Promise.reject(this.closedError);
    return new Promise<SmtpReply>((resolve, reject) => {
      this.queue.push({ resolve, reject });
    });
  }

  async command(cmd: string, expectedCode: number | number[]): Promise<SmtpReply> {
    const replyPromise = this.readReply();
    this.socket.write(`${cmd}\r\n`);
    const reply = await replyPromise;
    const allowed = Array.isArray(expectedCode) ? expectedCode : [expectedCode];
    if (!allowed.includes(reply.code)) {
      if (reply.code === 535 || reply.code === 534) {
        throw new Error(
          "Google rechazó la Contraseña de aplicación. Verifica que copiaste las 16 letras exactas de Contraseñas de aplicación de Google.",
        );
      }
      throw new Error(`Error SMTP (${reply.code}): ${reply.text.slice(0, 180)}`);
    }
    return reply;
  }

  close(): void {
    try {
      this.socket.end("QUIT\r\n");
    } catch {
      this.socket.destroy();
    }
  }
}

async function openAuthenticatedGmailSession(ownerEmail: string, rawAppPassword: string): Promise<SmtpSession> {
  const cleanEmail = ownerEmail.trim().toLowerCase();
  const appPass = normalizeGmailAppPassword(rawAppPassword);

  const socket = await new Promise<TLSSocket>((resolve, reject) => {
    const s = tlsConnect(
      {
        host: GMAIL_SMTP_HOST,
        port: GMAIL_SMTP_PORT,
        servername: GMAIL_SMTP_HOST,
        minVersion: "TLSv1.2",
      },
      () => resolve(s),
    );
    s.once("error", reject);
  });

  const session = new SmtpSession(socket);
  try {
    const greeting = await session.readReply();
    if (greeting.code !== 220) {
      throw new Error(`Respuesta inesperada de Gmail (${greeting.code}).`);
    }
    await session.command("EHLO everloop.studio", 250);
    const authToken = Buffer.from(`\0${cleanEmail}\0${appPass}`, "utf8").toString("base64");
    await session.command(`AUTH PLAIN ${authToken}`, 235);
    return session;
  } catch (err) {
    session.close();
    throw err;
  }
}

/** Verifies at $0 that Google SMTP accepts the 16-character App Password without sending an email. */
export async function verifyGmailAppPassword(ownerEmail: string, rawAppPassword: string): Promise<void> {
  const session = await openAuthenticatedGmailSession(ownerEmail, rawAppPassword);
  session.close();
}

/** Sends a 6-digit one-time verification code from `ownerEmail` to `ownerEmail`. */
export async function sendGmailOtpEmail(opts: {
  ownerEmail: string;
  appPassword: string;
  code: string;
  hostLabel: string;
}): Promise<void> {
  const email = opts.ownerEmail.trim().toLowerCase();
  const session = await openAuthenticatedGmailSession(email, opts.appPassword);
  try {
    await session.command(`MAIL FROM:<${email}>`, 250);
    await session.command(`RCPT TO:<${email}>`, [250, 251]);
    await session.command("DATA", 354);

    const subjectText = `Código de acceso a EverLoop Studio: ${opts.code}`;
    const subjectEncoded = `=?UTF-8?B?${Buffer.from(subjectText, "utf8").toString("base64")}?=`;
    const msgId = `<everloop-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@gmail.com>`;
    const dateHdr = new Date().toUTCString();

    const bodyLines = [
      "Hola Pedro,",
      "",
      `Tu código de verificación de un solo uso para entrar a EverLoop Studio (${opts.hostLabel}) es:`,
      "",
      `    ${opts.code}`,
      "",
      "Este código vence en 5 minutos y se invalida apenas lo uses.",
      "Si no solicitaste este acceso, ignora este mensaje: tus llaves siguen protegidas.",
    ];

    const message = [
      `From: "EverLoop Studio" <${email}>`,
      `To: <${email}>`,
      `Subject: ${subjectEncoded}`,
      `Date: ${dateHdr}`,
      `Message-ID: ${msgId}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      ...bodyLines,
      ".",
    ].join("\r\n");

    await session.command(message, 250);
  } finally {
    session.close();
  }
}

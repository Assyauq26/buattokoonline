import nodemailer from "nodemailer";

// Restricted to Brevo's authenticated submission endpoint; TLS is mandatory.
function transport(config) {
  return nodemailer.createTransport({
    host: "smtp-relay.brevo.com",
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    dnsTimeout: 5000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export async function verifySmtp(config) {
  const client = transport(config);
  try {
    if (await client.verify() !== true) throw new Error("smtp_unavailable");
  } finally {
    client.close();
  }
}

export async function sendSmtp(config, message) {
  const client = transport(config);
  try {
    const result = await client.sendMail(message);
    if (!Array.isArray(result.accepted) || result.accepted.length !== 1 ||
        String(result.accepted[0]).toLowerCase() !== message.to[0].toLowerCase() ||
        (result.rejected?.length ?? 0) !== 0) throw new Error("smtp_rejected");
  } finally {
    client.close();
  }
}

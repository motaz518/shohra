/** Transactional mail delivery through Resend (https://resend.com). No-op when RESEND_API_KEY is empty. */
export interface MailMessage {
  to: string;
  from: string;
  subject: string;
  body: string;
}

export async function deliverMail(apiKey: string, msg: MailMessage): Promise<void> {
  const key = apiKey.trim();
  if (!key) return;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: msg.from, to: [msg.to], subject: msg.subject, text: msg.body }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error(`[shohra-api] mail delivery failed (${res.status}): ${text.slice(0, 300)}`);
    }
  } catch (err) {
    console.error(`[shohra-api] mail delivery error: ${(err as Error).message}`);
  }
}

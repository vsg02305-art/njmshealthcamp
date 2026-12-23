# WhatsApp provider options (send from a phone number)

The app supports three automatic WhatsApp paths plus a free manual link fallback. Set
`WHATSAPP_PROVIDER` in **Settings → Environment Variables** to choose one explicitly.

| `WHATSAPP_PROVIDER` | Provider | Sender number | Cost / approval |
| --- | --- | --- | --- |
| `meta` | Meta WhatsApp Cloud API | The WhatsApp Business phone number linked to `WHATSAPP_PHONE_NUMBER_ID` | Meta Cloud API pricing; requires WhatsApp Business number + approved template for automatic first-contact messages |
| `twilio` | Twilio WhatsApp / SMS | `TWILIO_WHATSAPP_FROM` (Twilio number or sandbox), otherwise the staff-configured camp number | Paid Twilio account; sandbox number is easiest for testing |
| `aisensy` | AiSensy API campaigns | Campaign sender configured in AiSensy | Existing setup |
| `wa_link` | No API (manual) | Staff opens a one-tap `wa.me` link on any WhatsApp phone | Free |

When `WHATSAPP_PROVIDER` is unset/`auto`, priority is Meta → AiSensy → Twilio → manual `wa.me`.
If you explicitly select a provider but its credentials are missing, the app uses `wa.me`
links and shows a setup warning; it does not silently fall back to AiSensy.

Environment values apply after the next deployment. Never paste secrets into chat or source code.

## Option A — Meta WhatsApp Cloud API (recommended free-tier API)

Meta’s own Cloud API sends directly from your WhatsApp Business phone number without an
intermediary.

1. Create/open a Meta Developer app with the **WhatsApp** product and connect a WhatsApp
   Business phone number. Copy:
   - `WHATSAPP_CLOUD_TOKEN` — temporary or system-user access token
   - `WHATSAPP_PHONE_NUMBER_ID` — the connected phone number ID (numeric, not the phone number itself)
2. Add and verify a test recipient number in the Meta dashboard.
3. For automatic registration messages to people who have not messaged your business first,
   Meta requires an approved message template. Create a template with four body variables in
   this order:
   - `{{1}}` patient full name
   - `{{2}}` registration token
   - `{{3}}` camp date
   - `{{4}}` time slot
4. Add these variables in **Settings → Environment Variables**:

| Variable | Required | Meaning |
| --- | --- | --- |
| `WHATSAPP_PROVIDER` | Yes | `meta` |
| `WHATSAPP_CLOUD_TOKEN` | Yes | Meta access token |
| `WHATSAPP_PHONE_NUMBER_ID` | Yes | WhatsApp Business phone number ID |
| `WHATSAPP_CLOUD_REGISTRATION_TEMPLATE_NAME` | Yes for cold automatic messages | Exact approved template name |
| `WHATSAPP_TEMPLATE_LANGUAGE` | No | Template language code such as `hi` or `en_US` (default `en_US`) |
| `WHATSAPP_CLOUD_TURN_APPROACHING_TEMPLATE_NAME` | No | Optional approved template with 3 variables: first name, token, specialty |
| `WHATSAPP_CLOUD_TURN_CALLED_TEMPLATE_NAME` | No | Optional approved template with 3 variables: first name, token, specialty |
| `NOTIFICATION_TEST_RECIPIENT` | Recommended | The fallback default test number, e.g. `+919876543210`. Staff can also save or reset a test number from **Staff → Notification Outbox** |

Without a template name, Meta sends plain text. Plain text is delivered only if the recipient
already has an open WhatsApp service window (for example, they messaged the business within
the last 24 hours). Use an approved template for automatic registration confirmation.

## Option B — Twilio WhatsApp using a Twilio or sandbox number

1. Create a Twilio account and enable the WhatsApp sandbox (or connect an approved WhatsApp
   sender number).
2. For the sandbox, join the sandbox from the recipient phone by sending the displayed join
   code to the Twilio sandbox number.
3. Add these variables in **Settings → Environment Variables**:

| Variable | Required | Meaning |
| --- | --- | --- |
| `WHATSAPP_PROVIDER` | Yes | `twilio` |
| `TWILIO_ACCOUNT_SID` | Yes | Twilio Account SID |
| `TWILIO_AUTH_TOKEN` | Yes | Twilio Auth Token |
| `TWILIO_WHATSAPP_FROM` | Recommended | Sender address such as `whatsapp:+14155238886` (sandbox) or your approved Twilio WhatsApp number; `whatsapp:` is added automatically if omitted |
| `NOTIFICATION_TEST_RECIPIENT` | Recommended | A personal test number **different from the sender number** |
| `PUBLIC_URL` | No | Public app URL used for Twilio delivery-status callbacks |

If `TWILIO_WHATSAPP_FROM` is absent, Twilio uses the WhatsApp sending number saved in the staff
console. Twilio trial/sandbox limitations apply to unverified recipients.

## Option C — Free manual `wa.me` links and batch sender

Set `WHATSAPP_PROVIDER=wa_link` (or leave all provider credentials blank). Each registration
still succeeds and the outbox gives staff a one-tap `https://wa.me/<number>?text=...` link.
Open it on a phone with WhatsApp and press send from the camp’s own number.

In **Notification Outbox**, staff can also select pending messages and use **Free Batch Selected** or
**Free Batch All Pending**. The free batch runner shows one recipient at a time, opens their
pre-filled WhatsApp link, and moves to the next message when staff click **Sent & Next**. This needs
no paid API or credentials. See [free-whatsapp-batch.md](./free-whatsapp-batch.md).

## Verify after adding credentials

1. Deploy the app.
2. Open the staff console → **WhatsApp Notifications**. **Current provider** should show the
   selected provider (for Meta: **WhatsApp Cloud API (Meta)**) with no missing-variable warning.
3. In **Staff → Notification Outbox**, enter a personal WhatsApp number in **Test WhatsApp number** (different from the sender), click **Save Test Number**, then click **Send Test Message**. Use **Reset to Default** to return to `NOTIFICATION_TEST_RECIPIENT`, or type a different temporary number without saving.
4. Register one test patient and confirm the outbox row shows provider `meta` or `twilio` and a
   provider message ID (`wamid...` for Meta, Twilio SID for Twilio).
5. If a message is accepted by the provider but not received, open the provider’s own delivery
   report (Meta WhatsApp Manager / Twilio message logs) to see whether the recipient, template,
   phone number, or account billing blocked delivery.

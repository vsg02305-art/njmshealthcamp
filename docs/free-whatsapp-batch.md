# Free one-by-one WhatsApp batch sender

WhatsApp does not provide a free unattended API, so the app includes a free assisted batch workflow
that uses ordinary `https://wa.me/...` links from the camp’s own WhatsApp number.

## Use it from the staff console

1. Open **Staff → Notification Outbox**.
2. Set **Status** to **Ready to Send (WhatsApp link)** and/or **Failed**, or leave **All statuses**.
3. Tick the recipients you want and click **Free Batch Selected (N)**, or click **Free Batch All Pending (N)**.
4. The **Free Batch WhatsApp Sender** card shows one recipient at a time:
   - click **Open WhatsApp for #token**;
   - press **Send** in WhatsApp;
   - return to the staff console and click **Sent & Next**.
   Use **Skip** to keep that message pending, or **Stop Batch** to stop.
5. Each confirmed message is updated from **Ready to Send** to **Sent** in the outbox.

Messages for the batch need to exist as **Ready to Send** or **Failed**. New registrations become
Ready to Send when automatic sending is off or no API provider is active. To make new registrations
free-link based, either:

- turn off **Automatically send WhatsApp message after registration** in **Staff → WhatsApp Notifications**, or
- set `WHATSAPP_PROVIDER=wa_link` in **Settings → Environment Variables** and deploy.

## Important limits

- Open the staff console on the phone that has the camp WhatsApp number, or on desktop with
  WhatsApp Web signed in to that number.
- Keep the staff tab open during the batch. The runner does not automate WhatsApp clicking; staff
  press Send and confirm each message, so it remains against WhatsApp’s unsupported-automation risk.
- `wa.me` links open a pre-filled chat. WhatsApp may show a small “Message yourself” / chat confirmation
  depending on whether the recipient has your number saved.
- This workflow is free and manual-assisted, not an unattended API. For unattended delivery use the
  Meta WhatsApp Cloud API or Twilio options in [whatsapp-provider-setup.md](./whatsapp-provider-setup.md).

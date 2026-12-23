# AiSensy WhatsApp setup

The app can send camp WhatsApp messages automatically through AiSensy API campaigns.

To use Meta WhatsApp Cloud API or Twilio instead, set `WHATSAPP_PROVIDER=meta` or `WHATSAPP_PROVIDER=twilio` and follow [docs/whatsapp-provider-setup.md](./whatsapp-provider-setup.md). Existing AiSensy variables can stay saved; they are ignored while another provider is selected.

## 1. Add Settings values

Open the app branch in AppJet and go to **Settings → Environment variables**:

| Variable | Required | Meaning |
| --- | --- | --- |
| `AISENSY_API_KEY` | Yes | API key copied from AiSensy. Keep it secret. |
| `AISENSY_CAMPAIGN_NAME` | Yes* | Name of the approved AiSensy API campaign used for all message categories by default. Required unless a category-specific campaign such as `AISENSY_REGISTRATION_CAMPAIGN_NAME` is set. |
| `AISENSY_REGISTRATION_CAMPAIGN_NAME` | No | Separate campaign for registration confirmations. |
| `AISENSY_TURN_APPROACHING_CAMPAIGN_NAME` | No | Separate campaign for turn-approaching messages. |
| `AISENSY_TURN_CALLED_CAMPAIGN_NAME` | No | Separate campaign for turn-called messages. |
| `AISENSY_REGISTRATION_TEMPLATE_PARAMS` | No | Parameter order for the registration campaign. |
| `AISENSY_TURN_APPROACHING_TEMPLATE_PARAMS` | No | Parameter order for the turn-approaching campaign. |
| `AISENSY_TURN_CALLED_TEMPLATE_PARAMS` | No | Parameter order for the turn-called campaign. |
| `AISENSY_TEMPLATE_PARAMS` | No | Shared parameter order used when a category-specific value is absent. |
| `AISENSY_SOURCE` | No | Campaign source label sent to AiSensy. Defaults to the camp title. |

Environment variable values are applied on the next deployment; never paste API keys into chat or source code.

## 2. Create the AiSensy campaign(s)

Create an approved WhatsApp template/campaign in AiSensy whose variables match the parameter order configured above. The API payload uses:

```json
{
  "apiKey": "<AISENSY_API_KEY>",
  "campaignName": "<campaign name>",
  "destination": "919876543210",
  "userName": "Patient name",
  "templateParams": ["...ordered template values..."],
  "source": "NJMS Arogya Health Camp 2026"
}
```

Default parameter orders when no template parameter variables are set:

- Registration confirmation: `{name},{token},{date},{slot}`
- Turn approaching: `{firstName},{token},{specialty}`
- Turn called: `{firstName},{token},{specialty}`

Example override (use the exact comma order required by your approved campaign template):

```text
AISENSY_REGISTRATION_TEMPLATE_PARAMS={firstName},{token},{specialty},{slot},{date},{venue}
```

Available placeholders: `{name}`, `{firstName}`, `{token}`, `{slot}`, `{slotId}`, `{specialty}`, `{doctor}`, `{event}`, `{date}`, `{time}`, `{venue}`, `{phone}`, `{category}`, `{categoryLabel}`, `{message}`.

## 3. Configure the camp WhatsApp number

In the staff console, open **WhatsApp settings** and save the camp WhatsApp number (for example `9021998667`) with automatic sending turned on. The number is shown as the sender in the UI; AiSensy sends through your API campaign using the key above.

## 4. Verify

After adding the variables and redeploying, open the staff console. The provider status should show **AiSensy WhatsApp API** with no missing environment variables. Register one test patient; the outbox row should show **Sent** with provider `aisensy`.

`GET /api/public/bootstrap` exposes the full public provider status at `notificationProvider` and also includes a compatibility `whatsapp` summary with `mode`, `configured`, `autoSend`, and `sender`.

If `AISENSY_API_KEY` is missing or no AiSensy campaign (general or category-specific) is configured, the app falls back to the existing one-tap `wa.me` links instead of blocking registration. If only a category-specific campaign is set, messages for other categories fail clearly until a matching campaign is configured.

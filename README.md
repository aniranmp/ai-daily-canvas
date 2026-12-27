# AI Daily Canvas

Automatically create and publish three original AI-generated artworks each day to the public Telegram channel [@aiDailyCanvas](https://t.me/aiDailyCanvas).

## How it works

1. A Cloudflare Cron Trigger invokes the Worker hourly.
2. The Worker converts each scheduled UTC timestamp to `America/New_York` and runs only at 09:00, 15:00, and 21:00 local time.
3. Workers AI's GLM model creates a title and detailed image prompt.
4. FLUX.2 [klein] 4B generates a 1024 × 1024 image.
5. The Worker sends the image and full prompt as a Telegram photo caption.

## Services

- Cloudflare Workers
- Cloudflare Workers AI
  - Text: `@cf/zai-org/glm-4.7-flash`
  - Image: `@cf/black-forest-labs/flux-2-klein-4b`
- Telegram Bot API

No database or object storage is required. The image is sent directly from the Worker to Telegram.

## Required setup

### Telegram

- Create a bot with [@BotFather](https://t.me/BotFather).
- Add the bot to [@aiDailyCanvas](https://t.me/aiDailyCanvas) as a channel administrator.
- Grant the **Post Messages** permission.

### Cloudflare secret

In Cloudflare Dashboard, open **Workers & Pages → ai-daily-canvas-bot → Settings → Variables and Secrets** and create:

| Name | Type | Value |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Secret | The token issued by BotFather |

Never commit the bot token to this repository.

The Worker uses the Workers AI binding named `AI`; it is declared in `cloudflare.config.ts`.

## Schedule

The Worker publishes **one image at the start of every Tehran hour (24 images per day)**.

- Time zone: `Asia/Tehran` (IRST, UTC+03:30)
- Local posting times: `00:00` through `23:00`, every hour
- Cloudflare Cron expression: `30 * * * *` (minute 30 of every UTC hour)

Cloudflare Cron Triggers execute in UTC. Since Tehran is UTC+03:30, minute 30 UTC corresponds to the top of the hour in Tehran. The Worker also checks the local minute using the IANA time-zone name `Asia/Tehran`.

## Endpoints

- `GET /health` — returns non-sensitive runtime configuration and whether the Telegram token is configured.
- `POST /run` — optional manual run, protected by the `ADMIN_SECRET` Worker secret. It remains disabled until that secret is configured.

## Deploy with the Cloudflare CLI

Install and authenticate the Cloudflare CLI:

```sh
npm install --global cf
cf auth login
```

Install project dependencies and deploy:

```sh
npm install
cf deploy
```

This project uses Cloudflare's `cloudflare.config.ts` format. Do not add a Wrangler configuration file.

## Cost notes

Workers AI includes a daily free allocation of 10,000 Neurons on the Workers Free plan. At the current listed rate of 104.20 Neurons per 1024 × 1024 FLUX.2 Klein 4B output, 24 images use about 2,500.8 Neurons per day, before text generation. The text model adds usage, and actual totals vary with model output and pricing changes. This workload is currently expected to remain below the 10,000-Neuron daily allocation, provided other Workers AI usage on the same account does not consume the remaining allowance. Monitor usage in the Workers AI dashboard. The free allocation is not an unconditional guarantee of zero cost.

## Content notes

Prompts are generated for original, safe-for-work artwork. The text model is instructed to avoid logos, watermarks, copyrighted characters, real people's likenesses, sexual content, and graphic violence. Generated media should still be reviewed for platform rules and rights concerns.

const TEXT_MODEL = "@cf/zai-org/glm-4.7-flash";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const CHANNEL = "@aiDailyCanvas";
const TIME_ZONE = "America/New_York";
const POST_HOURS = new Set([9, 15, 21]);

interface WorkersAI {
  run(model: string, inputs: Record<string, unknown>): Promise<any>;
}

interface Env {
  AI: WorkersAI;
  TELEGRAM_BOT_TOKEN?: string;
  ADMIN_SECRET?: string;
}

interface Idea {
  title: string;
  prompt: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function getLocalParts(timestamp: number): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { hour: Number(values.hour), minute: Number(values.minute) };
}

function parseIdea(raw: unknown): Idea {
  const text = String(raw || "").trim();
  const titleMatch = text.match(/TITLE:\s*(.+)/i);
  const promptMatch = text.match(/PROMPT:\s*([\s\S]+)/i);

  const title = (titleMatch?.[1]?.trim() || "A Moment of Imagination")
    .replace(/^["']|["']$/g, "")
    .slice(0, 90);
  const prompt = (promptMatch?.[1]?.trim() || text)
    .replace(/^["']|["']$/g, "")
    .slice(0, 850);

  if (!prompt || prompt.length < 30) {
    throw new Error("The prompt model returned an empty or too-short image prompt.");
  }

  return { title, prompt };
}

async function createIdea(env: Env): Promise<Idea> {
  const result = await env.AI.run(TEXT_MODEL, {
    messages: [
      {
        role: "system",
        content:
          "You are an imaginative art director. Create original, visually rich, safe-for-work concepts for a public AI art channel. Avoid copyrighted characters, real people's likenesses, logos, trademarks, political persuasion, sexual content, graphic violence, and text rendered inside images. Vary themes: nature, architecture, science fiction, folklore-inspired scenes, macro photography, abstract art, cozy scenes, and surrealism. Avoid generic clichés.",
      },
      {
        role: "user",
        content:
          "Invent one fresh image concept. Return exactly this format and nothing else:\nTITLE: a short evocative title\nPROMPT: one detailed image-generation prompt (roughly 80-140 words) describing composition, subject, lighting, materials, atmosphere, and visual style. Do not request text, lettering, watermarks, signatures, or logos in the image.",
      },
    ],
    max_tokens: 320,
    temperature: 0.9,
    // GLM-4.7-Flash enables reasoning by default; disable it so the output
    // budget is spent on the image idea rather than hidden reasoning tokens.
    chat_template_kwargs: { enable_thinking: false },
  });

  const message = result?.choices?.[0]?.message;
  const content = message?.content;
  const raw =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part: any) => part?.text ?? "").join("\n")
        : typeof result?.response === "string"
          ? result.response
          : "";

  if (!raw.trim()) {
    const finishReason = result?.choices?.[0]?.finish_reason ?? "unknown";
    throw new Error(
      `Text model returned no visible content (finish_reason=${finishReason}). Check model output settings.`,
    );
  }

  return parseIdea(raw);
}

async function makeImage(env: Env, prompt: string): Promise<Blob> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", "1024");
  form.append("height", "1024");

  // FLUX.2 Klein accepts multipart form data even for prompt-only requests.
  const formResponse = new Response(form);
  const result = await env.AI.run(IMAGE_MODEL, {
    multipart: {
      body: formResponse.body,
      contentType: formResponse.headers.get("content-type"),
    },
  });

  if (!result?.image || typeof result.image !== "string") {
    throw new Error("The image model did not return a base64 image.");
  }

  const binary = atob(result.image);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: "image/jpeg" });
}

async function publishOne(env: Env): Promise<Record<string, unknown>> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return { skipped: true, reason: "TELEGRAM_BOT_TOKEN is not configured." };
  }

  const { title, prompt } = await createIdea(env);
  const photo = await makeImage(env, prompt);
  const caption = [
    title,
    "",
    "Prompt:",
    prompt,
    "",
    "🎨 AI-generated artwork",
    "#AIDailyCanvas #AIArt",
  ]
    .join("\n")
    .slice(0, 1000);

  const body = new FormData();
  body.append("chat_id", CHANNEL);
  body.append("caption", caption);
  body.append("photo", photo, "ai-daily-canvas.jpg");

  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`,
    { method: "POST", body },
  );
  const result = await response.json<any>();

  if (!response.ok || !result.ok) {
    throw new Error(`Telegram rejected the post: ${result.description || response.status}`);
  }

  return {
    ok: true,
    channel: CHANNEL,
    title,
    messageId: result.result?.message_id ?? null,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        service: "AI Daily Canvas",
        status: "online",
        channel: CHANNEL,
        timezone: TIME_ZONE,
        postingTimes: ["09:00", "15:00", "21:00"],
        textModel: TEXT_MODEL,
        imageModel: IMAGE_MODEL,
        telegramTokenConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        adminSecretConfigured: Boolean(env.ADMIN_SECRET),
      });
    }

    if (request.method === "POST" && url.pathname === "/run") {
      if (!env.ADMIN_SECRET) {
        return json({ ok: false, error: "ADMIN_SECRET is not configured." }, 503);
      }
      if (request.headers.get("authorization") !== `Bearer ${env.ADMIN_SECRET}`) {
        return json({ ok: false, error: "Unauthorized." }, 401);
      }

      try {
        const result = await publishOne(env);
        return json(result, result.skipped ? 503 : 200);
      } catch (error) {
        console.error("Manual publishing failed:", error);
        return json({ ok: false, error: String((error as Error)?.message || error) }, 502);
      }
    }

    return json({ error: "Not found." }, 404);
  },

  async scheduled(
    controller: { scheduledTime: number },
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void> {
    const local = getLocalParts(controller.scheduledTime);
    if (local.minute !== 0 || !POST_HOURS.has(local.hour)) return;

    ctx.waitUntil(
      publishOne(env).catch((error) => {
        console.error("Scheduled publishing failed:", error);
      }),
    );
  },
};

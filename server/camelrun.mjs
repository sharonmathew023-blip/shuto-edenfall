import Anthropic from "@anthropic-ai/sdk";

// camelRun serves the Managed Agents API under /anthropic. Do not add /v1:
// the SDK appends it, and it adds the managed-agents-2026-04-01 beta header.
export const CAMELRUN_BASE_URL = "https://run.camelai.com/anthropic";
export const DEFAULT_CAMELRUN_MODEL = "azure/gpt-6-luna";
export const VERIFY_CODEWORD = "EDENFALL-42";

const DEFAULT_TIMEOUT_MS = 120_000;

export function createCamelRunClient({ apiKey = process.env.CAMELRUN_API_KEY } = {}) {
  if (!apiKey) {
    throw new Error(
      "CAMELRUN_API_KEY is not set. Set a camelRun tenant key in the server environment (see .env.example).",
    );
  }

  return new Anthropic({
    apiKey,
    baseURL: CAMELRUN_BASE_URL,
  });
}

export async function runTurn(client, sessionId, text, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, onEvent = () => {} } = options;
  const abort = new AbortController();
  let stream;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    stream?.controller.abort();
    abort.abort();
  }, timeoutMs);
  timer.unref?.();

  try {
    // Open the stream before sending so no part of the turn is missed.
    stream = await client.beta.sessions.events.stream(
      sessionId,
      { event_deltas: ["agent.message"] },
      { signal: abort.signal },
    );

    try {
      await client.beta.sessions.events.send(
        sessionId,
        {
          events: [
            {
              type: "user.message",
              content: [{ type: "text", text }],
            },
          ],
        },
        { signal: abort.signal },
      );
    } catch (error) {
      stream.controller.abort();
      throw error;
    }

    const messages = [];

    for await (const event of stream) {
      onEvent(event);

      if (event.type === "agent.message") {
        const reply = event.content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("")
          .trim();
        if (reply) messages.push(reply);
        continue;
      }

      if (event.type === "session.error") {
        const type = event.error?.type ?? "unknown_error";
        const message = event.error?.message ?? "No error message was returned.";
        throw new Error(`camelRun session.error (${type}): ${message}`);
      }

      if (event.type === "session.status_terminated") {
        throw new Error("camelRun session was terminated before the turn completed.");
      }

      if (event.type === "session.status_idle") {
        const stopReason = event.stop_reason?.type ?? "unknown";
        if (stopReason !== "end_turn") {
          const details = event.stop_details ? ` (${JSON.stringify(event.stop_details)})` : "";
          throw new Error(`camelRun session stopped with "${stopReason}" instead of "end_turn"${details}.`);
        }

        const reply = messages.join("\n").trim();
        if (!reply) {
          throw new Error("camelRun session went idle without an agent.message reply.");
        }

        return {
          sessionId,
          reply,
          messages,
          stopReason,
          idleEventId: event.id,
        };
      }
    }

    throw new Error("camelRun event stream ended before session.status_idle.");
  } catch (error) {
    if (timedOut) {
      throw new Error(`camelRun turn did not finish within ${timeoutMs} ms.`, { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    stream?.controller.abort();
  }
}

export async function verifyCamelRun(options = {}) {
  const {
    client,
    apiKey,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    onProgress = () => {},
  } = options;
  const model = options.model ?? (process.env.CAMELRUN_MODEL?.trim() || DEFAULT_CAMELRUN_MODEL);
  const anthropic = client ?? createCamelRunClient({ apiKey });

  onProgress(`model: ${model}`);

  const environment = await anthropic.beta.environments.create({
    name: "SHUTO EDENFALL verification",
    config: { type: "cloud" },
  });
  onProgress(`environment: ${environment.id}`);

  const agent = await anthropic.beta.agents.create({
    name: "SHUTO EDENFALL Helper",
    model,
    tools: [{ type: "agent_toolset_20260401" }],
  });
  onProgress(`agent: ${agent.id}`);

  const session = await anthropic.beta.sessions.create({
    agent: agent.id,
    environment_id: environment.id,
  });
  const agentKey = session.camelrun_agent_key ?? session.camelrun_agent_id ?? null;
  onProgress(`session: ${session.id}${agentKey ? ` (camelRun agent: ${agentKey})` : ""}`);

  const first = await runTurn(
    anthropic,
    session.id,
    `Remember this codeword: ${VERIFY_CODEWORD}. Reply with exactly: READY`,
    { timeoutMs },
  );
  onProgress(`turn 1 reply: ${first.reply}`);

  const followUp = await runTurn(
    anthropic,
    session.id,
    "What is the codeword? Reply with only the codeword.",
    { timeoutMs },
  );
  onProgress(`turn 2 reply: ${followUp.reply}`);

  if (!followUp.reply.toUpperCase().includes(VERIFY_CODEWORD)) {
    throw new Error(
      `camelRun follow-up did not recall the codeword "${VERIFY_CODEWORD}" in the same session.`,
    );
  }

  return {
    model,
    environmentId: environment.id,
    agentId: agent.id,
    sessionId: session.id,
    camelrunAgentKey: agentKey,
    first,
    followUp,
  };
}

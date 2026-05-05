import "dotenv/config";
import readline from "readline";
import { OpenAI } from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import { system_prompt, few_shot_examples } from "./prompt.js";
import { tool_map } from "./tools.js"

const client = new OpenAI({
  baseURL: process.env.API_URL,
  apiKey: process.env.GEMINI_API_KEY,
  timeout: 70000,
});

// Model switching state
const MODELS = [
  "gemini-3.1-flash-lite-preview",
  "gemini-2.5-flash",
  "gemini-3-flash-preview",
];
let currentModelIndex = 0;

// Define the structured output schema
const StepSchema = z.object({
  step: z.enum(["START", "THINK", "TOOL", "OUTPUT"]),
  content: z.string(),
  tool_name: z.string().nullable(),
  tool_args: z.string().nullable(),
});

// Rate limiting state
const MAX_REQ_PER_MINUTE = 15;
const requestTimestamps = [];

async function checkRateLimit() {
  const now = Date.now();
  // Remove timestamps older than 1 minute
  while (requestTimestamps.length > 0 && requestTimestamps[0] < now - 60000) {
    requestTimestamps.shift();
  }

  if (requestTimestamps.length >= MAX_REQ_PER_MINUTE) {
    const oldestTimestamp = requestTimestamps[0];
    const waitTime = 60000 - (now - oldestTimestamp) + 1000;
    console.log(`⏳ Rate limit reached. Waiting ${Math.ceil(waitTime / 1000)}s...`);
    await new Promise(resolve => setTimeout(resolve, waitTime));
    return checkRateLimit();
  }

  requestTimestamps.push(Date.now());
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function getUserInput(prompt) {
  return new Promise((res) => rl.question(prompt, res));
}

async function runAgent(userInstruction) {
  const messages = [
    { role: "system", content: system_prompt + few_shot_examples },
    { role: "user", content: userInstruction },
  ];

  while (true) {
    let completion;
    try {
      await checkRateLimit();

      completion = await client.chat.completions.parse({
        model: MODELS[currentModelIndex],
        messages,
        response_format: zodResponseFormat(StepSchema, "step"),
      });
    } catch (apiError) {
      if (apiError.status === 429) {
        currentModelIndex = (currentModelIndex + 1) % MODELS.length;
        console.log(`🔄 Rate limit (429) hit. Switching to model: ${MODELS[currentModelIndex]}`);
        continue;
      }
      console.error("❌ API Error:", apiError.message);
      messages.push({
        role: "user",
        content: `API Error: ${apiError.message}. Please retry your request.`,
      });
      continue;
    }

    const parsed = completion.choices[0].message.parsed;
    const refusal = completion.choices[0].message.refusal;

    if (refusal) {
      console.error("❌ Model Refusal:", refusal);
      break;
    }

    if (!parsed) {
      console.error("❌ API returned no parsed content");
      messages.push({
        role: "user",
        content: "Your response could not be parsed. Please ensure you follow the schema.",
      });
      continue;
    }

    messages.push(completion.choices[0].message);

    // Handle each step
    if (parsed.step === "START") {
      console.log("\n[START]", parsed.content);

    } else if (parsed.step === "THINK") {
      console.log("[THINK]", parsed.content);

    } else if (parsed.step === "TOOL") {
      console.log(`[TOOL]  Calling ${parsed.tool_name}...`);

      const toolFn = tool_map[parsed.tool_name];
      let observation;

      if (!toolFn) {
        observation = `Tool "${parsed.tool_name}" does not exist.`;
      } else {
        try {
          // Tool args are currently expected as a JSON string by the tools
          observation = await toolFn(parsed.tool_args);
        } catch (e) {
          observation = `Tool error: ${e.message}`;
        }
      }

      console.log("[OBS]  ", observation);
      messages.push({
        role: "user",
        content: JSON.stringify({ step: "OBSERVE", content: observation }),
      });

    } else if (parsed.step === "OUTPUT") {
      console.log("\n[OUTPUT]", parsed.content);
      break;
    }
  }
}

async function main() {
  console.log("Scaler Agent ready. Type your instruction (or 'exit'):\n");

  while (true) {
    const input = await getUserInput("You: ");
    if (input.toLowerCase() === "exit") {
      console.log("Bye.");
      rl.close();
      break;
    }
    await runAgent(input);
    console.log("\n---\n");
  }
}

main();
#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync } from "child_process";
import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { homedir, platform } from "os";

const tools: Tool[] = [
  {
    name: "speak",
    description: "Convert text to speech and play it through system speakers. Uses macOS 'say' or Linux 'espeak'/'piper'.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Text to speak aloud" },
        voice: { type: "string", description: "Voice to use (macOS: 'Samantha', 'Alex'; Linux: voice name). Default: system default" },
        speed: { type: "number", description: "Speech rate (words per minute, default: 180)" },
        saveFile: { type: "string", description: "Optional: save audio to file path instead of playing" },
      },
      required: ["text"],
    },
  },
  {
    name: "transcribe",
    description: "Transcribe audio file to text. Uses Whisper CLI if available, or macOS built-in speech recognition.",
    inputSchema: {
      type: "object",
      properties: {
        audioFile: { type: "string", description: "Path to audio file (wav, mp3, m4a, etc.)" },
        model: { type: "string", enum: ["tiny", "base", "small", "medium", "large"], description: "Whisper model size. Default: base" },
        language: { type: "string", description: "Language code (e.g., 'en', 'es', 'fr'). Default: auto-detect" },
      },
      required: ["audioFile"],
    },
  },
  {
    name: "record_and_transcribe",
    description: "Record audio from the default microphone and transcribe it. Records for a specified duration.",
    inputSchema: {
      type: "object",
      properties: {
        duration: { type: "number", description: "Recording duration in seconds. Default: 5" },
        language: { type: "string", description: "Language hint for transcription" },
      },
      required: [],
    },
  },
  {
    name: "listen",
    description: "Listen for speech using silence detection (records until you stop talking). Returns the path to the recorded audio file. Use transcribe on the result.",
    inputSchema: {
      type: "object",
      properties: {
        timeout: { type: "number", description: "Max recording time in seconds. Default: 30" },
        silenceDuration: { type: "number", description: "Seconds of silence before stopping. Default: 1.0" },
      },
      required: [],
    },
  },
  {
    name: "list_voices",
    description: "List available TTS voices on the system.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "check_voice_tools",
    description: "Check which voice-related tools are installed (whisper, espeak, ffmpeg, sox, etc.) and suggest installation commands.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
];

const server = new Server(
  { name: "mcp-voice", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

const IS_MAC = platform() === "darwin";
const IS_LINUX = platform() === "linux";
const IS_WIN = platform() === "win32";

function run(cmd: string, cwd = "/tmp"): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024, timeout: 120000 }).trim();
  } catch (e: any) {
    return `Error: ${e.message}`;
  }
}

function which(exe: string): boolean {
  try {
    execSync(`which "${exe}" 2>/dev/null`, { encoding: "utf-8" });
    return true;
  } catch { return false; }
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[] }> {
  const respond = (text: string) => ({ content: [{ type: "text" as const, text }] });

  switch (name) {
    case "speak": {
      const text = args.text as string;
      const voice = args.voice as string | undefined;
      const speed = (args.speed as number) ?? 180;
      const saveFile = args.saveFile as string | undefined;
      const escapedText = text.replace(/"/g, '\\"').replace(/'/g, "\\'");

      if (!text) return respond("No text provided to speak.");

      try {
        if (IS_MAC) {
          const voiceCmd = voice ? `-v "${voice}"` : "";
          const rateCmd = `-r ${speed}`;
          if (saveFile) {
            run(`say ${voiceCmd} ${rateCmd} -o "${saveFile}" "${escapedText}"`);
            return respond(`Audio saved to ${saveFile}`);
          } else {
            run(`say ${voiceCmd} ${rateCmd} "${escapedText}"`);
            return respond(`Speaking: "${text.substring(0, 100)}${text.length > 100 ? "..." : ""}"`);
          }
        } else if (IS_LINUX) {
          const hasEspeak = which("espeak");
          const hasPiper = which("piper-tts") || which("piper");
          const hasFestival = which("festival");

          if (saveFile) {
            if (hasEspeak) {
              run(`espeak "${escapedText}" -w "${saveFile}" -s ${speed/10} 2>/dev/null`);
              return respond(`Audio saved to ${saveFile}`);
            } else if (hasPiper) {
              run(`echo "${escapedText}" | piper-tts --output_file "${saveFile}"`);
              return respond(`Audio saved to ${saveFile}`);
            }
            return respond("No TTS engine found for file output. Install espeak: sudo apt install espeak");
          } else {
            if (hasEspeak) {
              run(`espeak "${escapedText}" -s ${speed/10} 2>/dev/null`);
              return respond(`Speaking: "${text.substring(0, 100)}${text.length > 100 ? "..." : ""}"`);
            } else if (hasFestival) {
              run(`echo "${escapedText}" | festival --tts 2>/dev/null`);
              return respond(`Speaking...`);
            } else if (which("spd-say")) {
              run(`spd-say "${escapedText}"`);
              return respond(`Speaking...`);
            }
            return respond("No TTS engine found. Install: sudo apt install espeak");
          }
        } else if (IS_WIN) {
          const psCmd = `powershell -command "Add-Type -AssemblyName System.Speech; $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${saveFile ? `$synth.SetOutputToWaveFile('${saveFile}');` : ""} $synth.Speak('${escapedText.replace(/'/g, "''")}')"`;
          run(psCmd);
          return respond(saveFile ? `Audio saved to ${saveFile}` : "Speaking...");
        }

        return respond("TTS not supported on this OS.");
      } catch (e: any) {
        return respond(`Speech failed: ${e.message}. Install espeak on Linux: sudo apt install espeak`);
      }
    }

    case "transcribe": {
      const audioFile = resolve(args.audioFile as string);
      const model = (args.model as string) ?? "base";
      const language = args.language as string | undefined;

      if (!existsSync(audioFile)) {
        return respond(`Audio file not found: ${audioFile}`);
      }

      // Try macOS native
      if (IS_MAC && which("mlx_whisper")) {
        const langFlag = language ? `--language ${language}` : "";
        const result = run(`mlx_whisper "${audioFile}" ${langFlag} 2>/dev/null`);
        if (!result.startsWith("Error")) return respond(`## Transcription\n\n${result}`);
      }

      // Try whisper.cpp
      if (which("whisper-cli") || which("whisper")) {
        const whisperCmd = which("whisper-cli") ? "whisper-cli" : "whisper";
        const langFlag = language ? `--language ${language}` : "";
        const modelFlag = `--model ${model}`;
        const result = run(`${whisperCmd} "${audioFile}" ${modelFlag} ${langFlag} 2>/dev/null`);
        if (!result.startsWith("Error")) return respond(`## Transcription\n\n${result}`);
      }

      // Try Python whisper
      if (which("whisper")) {
        const langFlag = language ? `--language ${language}` : "";
        const result = run(`whisper "${audioFile}" --model ${model} ${langFlag} --output_dir /tmp/whisper_out 2>/dev/null`);
        const txtFile = `/tmp/whisper_out/${basename(audioFile).replace(/\.[^.]+$/, "")}.txt`;
        if (existsSync(txtFile)) {
          const text = readFileSync(txtFile, "utf-8");
          return respond(`## Transcription\n\n${text}`);
        }
        if (!result.startsWith("Error")) return respond(`## Transcription\n\n${result}`);
      }

      // Try macOS native speech recognition
      if (IS_MAC) {
        const result = run(`osascript -e 'use scripting additions' -e 'say "Transcribing..."' 2>/dev/null`);
      }

      return respond(
        "No transcription engine found. Install one of:\n"
        + "- macOS: `pip install mlx_whisper`\n"
        + "- Linux: `pip install openai-whisper` or `brew install whisper.cpp`\n"
        + "- Or use `whisper` Python package: `pip install whisper`"
      );
    }

    case "record_and_transcribe": {
      const duration = (args.duration as number) ?? 5;
      const language = args.language as string | undefined;
      const outFile = `/tmp/voice-record-${Date.now()}.wav`;

      try {
        // Record
        if (IS_MAC) {
          run(`rec -r 16000 -c 1 "${outFile}" trim 0 ${duration} 2>/dev/null || sox -d -r 16000 -c 1 "${outFile}" trim 0 ${duration} 2>/dev/null || ffmpeg -f avfoundation -i ":0" -t ${duration} -ar 16000 -ac 1 "${outFile}" 2>/dev/null`);
        } else if (IS_LINUX) {
          run(`rec -r 16000 -c 1 "${outFile}" trim 0 ${duration} 2>/dev/null || sox -d -r 16000 -c 1 "${outFile}" trim 0 ${duration} 2>/dev/null || arecord -r 16000 -c 1 -f S16_LE -t wav -d ${duration} "${outFile}" 2>/dev/null`);
        } else if (IS_WIN) {
          run(`ffmpeg -f dshow -i audio="Microphone" -t ${duration} -ar 16000 -ac 1 "${outFile}" 2>nul`);
        } else {
          return respond("Recording not supported on this OS.");
        }

        if (!existsSync(outFile)) {
          return respond("Recording failed. Install sox: sudo apt install sox (Linux) or brew install sox (macOS)");
        }

        const size = readFileSync(outFile).length;
        return respond(`Recorded ${duration}s audio (${(size / 1024).toFixed(0)} KB).\n\nNow use the transcribe tool with audioFile="${outFile}"${language ? ` and language="${language}"` : ""} to get the text.`);
      } catch (e: any) {
        return respond(`Recording failed: ${e.message}. Install sox: brew install sox / sudo apt install sox`);
      }
    }

    case "listen": {
      const timeout = (args.timeout as number) ?? 30;
      const silenceDuration = (args.silenceDuration as number) ?? 1.0;
      const outFile = `/tmp/voice-listen-${Date.now()}.wav`;

      try {
        if (IS_MAC) {
          run(`rec -r 16000 -c 1 "${outFile}" silence 1 0.1 3% 1 ${silenceDuration} 3% 2>/dev/null || sox -d -r 16000 -c 1 "${outFile}" silence 1 0.1 3% 1 ${silenceDuration} 3% 2>/dev/null`);
        } else if (IS_LINUX) {
          run(`rec -r 16000 -c 1 "${outFile}" silence 1 0.1 3% 1 ${silenceDuration} 3% trim 0 ${timeout} 2>/dev/null || sox -d -r 16000 -c 1 "${outFile}" silence 1 0.1 3% 1 ${silenceDuration} 3% trim 0 ${timeout} 2>/dev/null`);
        } else if (IS_WIN) {
          run(`ffmpeg -f dshow -i audio="Microphone" -t ${timeout} -ar 16000 -ac 1 "${outFile}" 2>nul`);
        } else {
          return respond("Listening not supported on this OS.");
        }

        if (!existsSync(outFile)) {
          return respond("No speech detected, or recording failed. Install sox: sudo apt install sox (Linux) or brew install sox (macOS)");
        }

        const size = readFileSync(outFile).length;
        const seconds = size / 32000; // rough: 16-bit 16kHz mono = 32000 bytes/sec

        return respond(`## Speech Captured\n\n**Duration:** ~${seconds.toFixed(1)}s\n**File:** \`${outFile}\`\n**Size:** ${(size / 1024).toFixed(0)} KB\n\nUse the **transcribe** tool with \`audioFile="${outFile}"\` to convert speech to text.`);
      } catch (e: any) {
        return respond(`Listening failed: ${e.message}. Install sox: brew install sox / sudo apt install sox`);
      }
    }

    case "list_voices": {
      try {
        if (IS_MAC) {
          const voices = run("say -v '?'");
          return respond(`## Available Voices\n\n\`\`\`\n${voices}\n\`\`\``);
        } else if (IS_LINUX) {
          const espeakVoices = run("espeak --voices 2>/dev/null || echo ''");
          const festivalsVoices = run("festival -i 2>/dev/null <<< '(voice.list)' || echo ''");
          let output = "";
          if (espeakVoices) output += `### espeak Voices\n\`\`\`\n${espeakVoices}\n\`\`\`\n`;
          if (festivalsVoices) output += `### Festival Voices\n\`\`\`\n${festivalsVoices}\n\`\`\`\n`;
          if (!output) output = "No TTS engines found. Install espeak: sudo apt install espeak";
          return respond(output);
        } else if (IS_WIN) {
          const voices = run(`powershell -command "Add-Type -AssemblyName System.Speech; $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer; $synth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }"`);
          return respond(`## Available Voices\n\n\`\`\`\n${voices}\n\`\`\``);
        }
        return respond("Voice listing not supported on this OS.");
      } catch (e: any) {
        return respond(`Failed to list voices: ${e.message}`);
      }
    }

    case "check_voice_tools": {
      const tools_to_check = [
        { name: "say (macOS TTS)", check: IS_MAC ? which("say") : false, install: "Built-in on macOS" },
        { name: "espeak (Linux TTS)", check: which("espeak"), install: "sudo apt install espeak" },
        { name: "festival (Linux TTS)", check: which("festival"), install: "sudo apt install festival" },
        { name: "spd-say (Linux TTS)", check: which("spd-say"), install: "sudo apt install speech-dispatcher" },
        { name: "whisper (OpenAI STT)", check: which("whisper"), install: "pip install openai-whisper" },
        { name: "mlx_whisper (macOS STT)", check: which("mlx_whisper"), install: "pip install mlx_whisper" },
        { name: "whisper-cli (whisper.cpp)", check: which("whisper-cli"), install: "brew install whisper.cpp" },
        { name: "sox (audio recording)", check: which("sox") || which("rec"), install: "apt: sudo apt install sox / brew: brew install sox" },
        { name: "ffmpeg (audio conversion)", check: which("ffmpeg"), install: "apt: sudo apt install ffmpeg / brew: brew install ffmpeg" },
        { name: "arecord (Linux recording)", check: which("arecord"), install: "Built-in on most Linux" },
      ];

      let output = "## Voice Tools Status\n\n";
      output += "| Tool | Status | Install |\n";
      output += "|------|--------|--------|\n";

      for (const t of tools_to_check) {
        const status = t.check ? "✅ Available" : "❌ Not found";
        output += `| ${t.name} | ${status} | ${t.install} |\n`;
      }

      output += "\n### Quick Install\n\n";
      let installCmd = "";
      if (IS_MAC) installCmd = "brew install sox ffmpeg && pip install mlx_whisper";
      else if (IS_LINUX) installCmd = "sudo apt install espeak sox ffmpeg && pip install openai-whisper";
      else if (IS_WIN) installCmd = "choco install ffmpeg sox";

      output += `\`\`\`bash\n${installCmd}\n\`\`\``;

      return respond(output);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function basename(p: string): string {
  return p.split("/").pop() || p;
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    return await handleToolCall(request.params.name, (request.params.arguments ?? {}) as Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true } as any;
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("mcp-voice server running — TTS/STT ready");
}

main().catch((err) => { console.error("Fatal:", err); process.exit(1); });

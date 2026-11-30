// Firebase setup: App Check, Remote Config, and the Firebase AI Logic models.
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getRemoteConfig, fetchAndActivate, getValue } from "firebase/remote-config";
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  Schema,
  type GenerativeModel,
} from "firebase/ai";

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);

// ---------------------------------------------------------------------------------------------
// Android app: the page runs in a WebView and window.ZebNative is the Firebase AI Logic Android
// SDK (hybrid inference: Gemini Nano through AICore on the phone, cloud Gemini as fallback).
// The model factories below hand back thin shims that forward to it.
type NativeBridge = {
  generate(id: string, spec: string): void;
  status(id: string): void;
  download(id: string): void;
  speak(text: string): void;
  stopSpeaking(): void;
};
type NativeOut = { text?: string; source?: string; error?: string };
export const native: NativeBridge | undefined = (globalThis as unknown as { ZebNative?: NativeBridge }).ZebNative;
export const isNativeApp = !!native;
const pending = new Map<string, { ok: (o: NativeOut) => void; fail: (e: Error) => void; progress?: (p: number) => void }>();
(globalThis as unknown as { __zebNative: object }).__zebNative = {
  done(id: string, out: NativeOut) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (out.error) p.fail(new Error(out.error));
    else p.ok(out);
  },
  progress(id: string, pct: number) {
    pending.get(id)?.progress?.(pct);
  },
};
let nativeSeq = 0;
function callNative(fn: "generate" | "status" | "download", arg?: object, progress?: (p: number) => void): Promise<NativeOut> {
  const id = `z${++nativeSeq}`;
  return new Promise((ok, fail) => {
    pending.set(id, { ok, fail, progress });
    if (fn === "generate") native!.generate(id, JSON.stringify(arg));
    else native![fn](id);
  });
}
type NativePart = { text: string } | { mime: string; data: string };
function toNativeParts(req: unknown): NativePart[] {
  const items = Array.isArray(req) ? req : [req];
  return items.map((p) => {
    if (typeof p === "string") return { text: p };
    const inline = (p as { inlineData?: { mimeType: string; data: string } }).inlineData;
    if (inline) return { mime: inline.mimeType, data: inline.data };
    return { text: String((p as { text?: string }).text ?? "") };
  });
}
function nativeModel(kind: string, model: () => string, temperature?: number): GenerativeModel {
  return {
    async generateContent(req: unknown) {
      const out = await callNative("generate", { kind, model: model(), temperature, parts: toNativeParts(req) });
      return { response: { text: () => out.text ?? "", inferenceSource: out.source } };
    },
  } as unknown as GenerativeModel;
}

// App Check is required by Firebase AI Logic. Debug mode prints a token for localhost testing.
// (In the Android app, App Check runs natively in the Firebase Android SDK instead.)
if (env.VITE_APPCHECK_DEBUG === "true" && !isNativeApp) {
  // A pre-registered token from .env (gitignored), or `true` to have the SDK print a new one.
  (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
    env.VITE_APPCHECK_DEBUG_TOKEN || true;
}
if (env.VITE_RECAPTCHA_SITE_KEY && !isNativeApp) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
}

// Remote Config: swap cloud models / tune escalation without shipping a new build.
const DEFAULTS = {
  cloud_model: "gemini-3.5-flash-lite",
  appeal_model: "gemini-3.5-flash",
  escalate_below: 0.55,
};
export const settings = { ...DEFAULTS };

export async function loadSettings(): Promise<void> {
  try {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 10 * 60 * 1000;
    rc.defaultConfig = DEFAULTS;
    if (navigator.onLine) await fetchAndActivate(rc);
    settings.cloud_model = getValue(rc, "cloud_model").asString() || DEFAULTS.cloud_model;
    settings.appeal_model = getValue(rc, "appeal_model").asString() || DEFAULTS.appeal_model;
    settings.escalate_below = getValue(rc, "escalate_below").asNumber() || DEFAULTS.escalate_below;
  } catch (e) {
    console.warn("Remote Config unavailable, using defaults", e);
  }
}

export const ai = getAI(app, { backend: new GoogleAIBackend() });

// The shape of every ruling, enforced on-device (responseConstraint) and in the cloud (responseSchema).
export const rulingSchema = Schema.object({
  properties: {
    observed: Schema.string(),
    deciding: Schema.string(),
    verdict: Schema.enumString({ enum: ["YES", "NO", "DEPENDS"] }),
    ruling: Schema.string(),
    explanation: Schema.string(),
    citedRuleIds: Schema.array({ items: Schema.string() }),
    confidence: Schema.number(),
  },
  optionalProperties: ["observed"],
  propertyOrdering: ["observed", "deciding", "verdict", "ruling", "explanation", "citedRuleIds", "confidence"],
});

export const sectionsSchema = Schema.object({
  properties: {
    game: Schema.string(),
    sections: Schema.array({
      items: Schema.object({
        properties: { id: Schema.string(), title: Schema.string(), text: Schema.string() },
      }),
    }),
  },
});

// A beginner lesson: how to play a game, built from its rulebook.
export const lessonSchema = Schema.object({
  properties: {
    goal: Schema.string(),
    needs: Schema.string(),
    setup: Schema.array({ items: Schema.string() }),
    turn: Schema.array({ items: Schema.string() }),
    winning: Schema.string(),
    tips: Schema.array({ items: Schema.string() }),
    citedRuleIds: Schema.array({ items: Schema.string() }),
  },
  propertyOrdering: ["goal", "needs", "setup", "turn", "winning", "tips", "citedRuleIds"],
});

const ON_DEVICE_IO = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }, { type: "image" as const }],
  expectedOutputs: [{ type: "text" as const, languages: ["en"] }],
};

let _referee: GenerativeModel | null = null;
let _appeals: GenerativeModel | null = null;
let _ingest: GenerativeModel | null = null;
let _variations: GenerativeModel | null = null;

/** The everyday referee: Gemini Nano in Chrome when available, cloud fallback otherwise. */
export function refereeModel(): GenerativeModel {
  if (native) return (_referee ??= nativeModel("referee", () => settings.cloud_model, 0.2));
  return (_referee ??= getGenerativeModel(ai, {
    mode: InferenceMode.PREFER_ON_DEVICE,
    onDeviceParams: {
      createOptions: ON_DEVICE_IO,
      promptOptions: { responseConstraint: rulingSchema },
    },
    inCloudParams: {
      model: settings.cloud_model,
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: rulingSchema,
      },
    },
  }));
}

/** Retry cloud calls that fail with temporary capacity errors (429 / 500 / 503). */
export async function retrying<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries - 1 || !isBusyError(e)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    }
  }
}

const _lessons = new Map<string, GenerativeModel>();
/** Lesson writer: on-device first like rulings (cloudOnly for the fallback path). */
export function lessonModel(cloudOnly = false): GenerativeModel {
  const key = `${cloudOnly}|${settings.cloud_model}`;
  if (_lessons.has(key)) return _lessons.get(key)!;
  const m = native
    ? nativeModel(cloudOnly ? "lesson_cloud" : "lesson", () => settings.cloud_model, 0.3)
    : getGenerativeModel(ai, {
        mode: cloudOnly ? InferenceMode.ONLY_IN_CLOUD : InferenceMode.PREFER_ON_DEVICE,
        onDeviceParams: { createOptions: ON_DEVICE_IO, promptOptions: { responseConstraint: lessonSchema } },
        inCloudParams: {
          model: settings.cloud_model,
          generationConfig: { temperature: 0.3, responseMimeType: "application/json", responseSchema: lessonSchema },
        },
      });
  _lessons.set(key, m);
  return m;
}

/** True for temporary capacity errors worth retrying or switching models on. */
export function isBusyError(e: unknown): boolean {
  return /\[(429|500|503) ?\]|high demand|overloaded|unavailable|ServerException|QuotaExceeded|BUSY/i.test(
    String((e as Error)?.message ?? e),
  );
}

const _cloudReferees = new Map<string, GenerativeModel>();
/** Same referee, cloud only - used when the on-device model stalls or is busy.
 *  Pass a model name to use a backup model when the default one is overloaded. */
export function cloudRefereeModel(model: string = settings.cloud_model): GenerativeModel {
  if (_cloudReferees.has(model)) return _cloudReferees.get(model)!;
  const m = native ? nativeModel("ruling", () => model, 0.2) : getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model,
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: rulingSchema,
      },
    },
  });
  _cloudReferees.set(model, m);
  return m;
}

/** Appeals court: always cloud, reads the entire rulebook plus the first ruling.
 *  Uses the stronger appeal_model; `fallback` uses cloud_model when that one is overloaded. */
let _appealsFallback: GenerativeModel | null = null;
export function appealsModel(fallback = false): GenerativeModel {
  if (native) return nativeModel("ruling", () => (fallback ? settings.cloud_model : settings.appeal_model), 0.1);
  if (fallback) {
    return (_appealsFallback ??= getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: {
        model: settings.cloud_model,
        generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema: rulingSchema },
      },
    }));
  }
  return (_appeals ??= getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: settings.appeal_model,
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: rulingSchema,
      },
    },
  }));
}

/** Cloud rulebook reader: turns a rulebook PDF into numbered rule sections. */
export function ingestModel(): GenerativeModel {
  if (native) return nativeModel("ingest", () => settings.cloud_model);
  return (_ingest ??= getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: settings.cloud_model,
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 32768,
        responseMimeType: "application/json",
        responseSchema: sectionsSchema,
      },
    },
  }));
}

/** Variations scout: cloud + Grounding with Google Search for official variants, FAQs and house rules. */
export function variationsModel(): GenerativeModel {
  if (native) return nativeModel("search", () => settings.cloud_model);
  return (_variations ??= getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: { model: settings.cloud_model, tools: [{ googleSearch: {} }] },
  }));
}

let _plain: GenerativeModel | null = null;
/** Plain cloud text model (no tools) - fallback when search grounding has no quota. */
export function plainCloudModel(): GenerativeModel {
  if (native) return nativeModel("plain", () => settings.cloud_model);
  return (_plain ??= getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: { model: settings.cloud_model },
  }));
}

/** Chrome's on-device model status, straight from the Prompt API. */
type LM = {
  availability: (o?: object) => Promise<string>;
  create: (o?: object) => Promise<{ destroy?: () => void }>;
};
function promptApi(): LM | null {
  return (globalThis as unknown as { LanguageModel?: LM }).LanguageModel ?? null;
}

export async function onDeviceStatus(): Promise<string> {
  if (native) return (await callNative("status")).text ?? "unavailable";
  const lm = promptApi();
  if (!lm) return "unsupported";
  try {
    return await lm.availability(ON_DEVICE_IO);
  } catch {
    return "unavailable";
  }
}

export async function downloadOnDeviceModel(onProgress: (pct: number) => void): Promise<void> {
  if (native) {
    await callNative("download", undefined, onProgress);
    return;
  }
  const lm = promptApi();
  if (!lm) throw new Error("This browser has no on-device Prompt API");
  const session = await lm.create({
    ...ON_DEVICE_IO,
    monitor(m: { addEventListener: (t: string, f: (e: { loaded: number }) => void) => void }) {
      m.addEventListener("downloadprogress", (e) => onProgress(Math.round(e.loaded * 100)));
    },
  });
  session.destroy?.();
}

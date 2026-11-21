import { BridgeCallError, type BridgeLike, type SecretFetch } from "@autoexcel/agent";
import { invoke, isTauri } from "@tauri-apps/api/core";

export const inTauri = isTauri();

/** ExcelBridge via the Rust sidecar client. Errors carry a stable `kind`. */
export const bridge: BridgeLike = {
  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!inTauri)
      throw new BridgeCallError(
        "no_desktop",
        "Run inside the AutoExcel desktop app to reach Excel.",
      );
    try {
      return await invoke<T>("bridge_call", { method, params });
    } catch (e) {
      const err = e as { kind?: string; message?: string };
      throw new BridgeCallError(err.kind ?? "bridge_error", err.message ?? String(e));
    }
  },
};

interface NativeResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const NULL_BODY = new Set([101, 204, 205, 304]);

/**
 * `fetch` for model providers, executed in Rust (no CORS; the API key named by `secretName`
 * is added from Windows Credential Manager and never enters this webview).
 */
export const secretFetch: SecretFetch = (secretName) => async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => {
    headers[k] = v;
  });
  const body =
    typeof init?.body === "string"
      ? init.body
      : init?.body
        ? await new Response(init.body).text()
        : undefined;
  if (!inTauri) return fetch(input, init);
  const res = await invoke<NativeResponse>("llm_fetch", {
    req: { url, method: init?.method ?? "GET", headers, body, authSecret: secretName },
  });
  return new Response(NULL_BODY.has(res.status) ? null : res.body, {
    status: res.status,
    headers: res.headers,
  });
};

export const secrets = {
  has: (name: string) =>
    inTauri ? invoke<boolean>("secret_has", { name }) : Promise.resolve(false),
  set: (name: string, value: string) => invoke<void>("secret_set", { name, value }),
  remove: (name: string) => invoke<void>("secret_delete", { name }),
};

export const overlay = {
  hide: () => (inTauri ? invoke<void>("overlay_hide") : Promise.resolve()),
  setSize: (width: number, height: number) =>
    inTauri ? invoke<void>("overlay_set_size", { width, height }) : Promise.resolve(),
};

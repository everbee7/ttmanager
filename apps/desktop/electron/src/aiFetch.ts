import { net, type Session } from "electron";

export type ProxyLogin = () => { username: string; password: string } | null;

/** The proxy said no to the name and password, or wants some and got none. */
export class ProxyLoginError extends Error {}

/**
 * `fetch` over a session of Electron's, so that its proxy and the certificates of Windows count.
 * The session's own `fetch` can't sign in to a proxy; a plain request can.
 */
export function sessionFetch(session: () => Session, login: ProxyLogin) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const asked = new Request(input, init);
    const body = asked.body ? Buffer.from(await asked.arrayBuffer()) : null;
    const { signal } = asked;
    signal.throwIfAborted();
    return new Promise<Response>((resolve, reject) => {
      // The API never redirects, and the key must not follow somewhere else.
      const request = net.request({ method: asked.method, url: asked.url, session: session(), redirect: "error", useSessionCookies: false, cache: "no-store" });
      let feed: ReadableStreamDefaultController<Uint8Array> | null = null;
      let ended = false;
      let tried = false;
      let refused = false;
      const fail = (error: unknown) => {
        if (ended) return;
        ended = true;
        signal.removeEventListener("abort", stop);
        if (feed) feed.error(error);
        else reject(error);
      };
      const stop = () => {
        fail(signal.reason ?? new DOMException("Stopped", "AbortError"));
        request.abort();
      };
      signal.addEventListener("abort", stop, { once: true });
      asked.headers.forEach((value, name) => {
        if (!/^(host|content-length|connection)$/i.test(name)) request.setHeader(name, value);
      });
      request.on("login", (info, answer) => {
        const known = info.isProxy ? login() : null;
        if (tried || !known?.username) {
          refused = info.isProxy;
          return answer();
        }
        tried = true;
        answer(known.username, known.password);
      });
      request.on("error", (error) => fail(refused ? new ProxyLoginError("The proxy refused the sign-in") : error));
      request.on("response", (response) => {
        if (response.statusCode === 407) {
          fail(new ProxyLoginError("The proxy refused the sign-in"));
          return request.abort();
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers)) for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
        const stream = new ReadableStream<Uint8Array>({
          start: (controller) => { feed = controller; },
          cancel: () => { ended = true; signal.removeEventListener("abort", stop); request.abort(); }
        });
        response.on("data", (chunk) => { if (!ended) feed?.enqueue(new Uint8Array(chunk)); });
        response.on("end", () => {
          if (ended) return;
          ended = true;
          signal.removeEventListener("abort", stop);
          feed?.close();
        });
        response.on("aborted", () => fail(new Error("The connection was cut")));
        response.on("error", (error: Error) => fail(error));
        const empty = [204, 205, 304].includes(response.statusCode);
        resolve(new Response(empty ? null : stream, { status: response.statusCode, statusText: response.statusMessage, headers }));
      });
      request.end(body ?? undefined);
    });
  };
}

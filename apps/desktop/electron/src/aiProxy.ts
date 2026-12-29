/** The way to Claude's servers: the one Windows uses, a straight one, or a proxy of the user's own. */
export type ProxyScheme = "http" | "https" | "socks5";
export type ProxyParts = { scheme: ProxyScheme; host: string; port: number; username: string; password: string };

const DEFAULT_PORT: Record<ProxyScheme, number> = { http: 8080, https: 443, socks5: 1080 };
const HOST = /^(?:[a-z0-9](?:[a-z0-9-_.]*[a-z0-9])?|\[[0-9a-f:.]+\])$/i;

const decoded = (value: string) => {
  try { return decodeURIComponent(value); } catch { return value; }
};

/**
 * Reads an address the way proxy sellers write them: "host:port", "scheme://user:password@host:port"
 * or "host:port:user:password". Throws a sentence for the user when it is none of these.
 */
export function readProxy(typed: string, scheme: ProxyScheme = "http"): ProxyParts {
  let text = typed.trim().replace(/\/+$/, "");
  const named = /^([a-z0-9]+):\/\//i.exec(text);
  if (named) {
    const name = named[1].toLowerCase().replace(/^socks5?h?$/, "socks5");
    if (name !== "http" && name !== "https" && name !== "socks5") throw new Error("Use an HTTP, HTTPS or SOCKS5 proxy");
    scheme = name;
    text = text.slice(named[0].length);
  }
  let username = "";
  let password = "";
  const at = text.lastIndexOf("@");
  if (at >= 0) {
    const login = text.slice(0, at);
    const colon = login.indexOf(":");
    username = decoded(colon < 0 ? login : login.slice(0, colon));
    password = colon < 0 ? "" : decoded(login.slice(colon + 1));
    text = text.slice(at + 1);
  } else if (!text.startsWith("[")) {
    const parts = text.split(":");
    if (parts.length >= 4) {
      username = parts[2];
      password = parts.slice(3).join(":");
      text = `${parts[0]}:${parts[1]}`;
    }
  }
  const place = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(text);
  if (!place || !HOST.test(place[1])) throw new Error("That is not a proxy address");
  const port = place[2] === undefined ? DEFAULT_PORT[scheme] : Number(place[2]);
  if (port < 1 || port > 65535) throw new Error("The port goes from 1 to 65535");
  return { scheme, host: place[1], port, username, password };
}

/** What Chromium wants to hear. Nothing after it, so a dead proxy never turns into a direct connection. */
export const proxyRules = (proxy: Pick<ProxyParts, "scheme" | "host" | "port">) => `${proxy.scheme}://${proxy.host}:${proxy.port}`;

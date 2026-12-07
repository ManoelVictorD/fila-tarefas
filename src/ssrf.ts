import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Proteção contra SSRF (B10) para o handler `http-call`: o servidor só busca
 * URL fornecida pelo usuário depois de provar que o destino é público.
 *
 * Bloqueia: loopback, rede privada (RFC 1918), link-local (169.254/16 — onde
 * vive o metadata endpoint das nuvens), CGNAT (100.64/10), documentação
 * (TEST-NET), multicast, reservado e IPv6 local/ULA/link-local.
 *
 * Limitação conhecida (registrada no THREAT-MODEL): TOCTOU de DNS — o IP é
 * resolvido antes do fetch; um DNS que muda a resposta entre a checagem e a
 * conexão poderia desviar o destino. Mitigação: o fetch usa o mesmo hostname
 * e o risco residual é aceito para a v1 (sem proxy de egresso).
 */

export type DnsLookupFn = (
  hostname: string,
) => Promise<{ address: string; family: number }[]>;

const defaultLookup: DnsLookupFn = (hostname) => dnsLookup(hostname, { all: true });

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    n = n * 256 + octet;
  }
  return n >>> 0;
}

function inRange(ipInt: number, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split("/");
  const baseInt = ipv4ToInt(base);
  const bits = Number(bitsRaw);
  if (baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const BLOCKED_IPV4_CIDRS = [
  "0.0.0.0/8", // "este host" / inválido
  "10.0.0.0/8", // RFC 1918
  "100.64.0.0/10", // CGNAT
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local — metadata endpoint (169.254.169.254)
  "172.16.0.0/12", // RFC 1918
  "192.0.0.0/24", // IETF
  "192.0.2.0/24", // TEST-NET-1
  "192.31.196.0/24", // AS112
  "192.52.193.0/24", // AMT
  "192.88.99.0/24", // 6to4 relay (depreciado)
  "192.168.0.0/16", // RFC 1918
  "192.175.48.0/24", // AS112
  "198.18.0.0/15", // benchmarking
  "198.51.100.0/24", // TEST-NET-2
  "203.0.113.0/24", // TEST-NET-3
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reservado
  "255.255.255.255/32", // broadcast
];

export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return false;
    return !BLOCKED_IPV4_CIDRS.some((cidr) => inRange(n, cidr));
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return false;
    if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) return false; // fe80::/10 link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return false; // fc00::/7 ULA
    if (lower.startsWith("ff")) return false; // multicast
    if (lower.startsWith("2001:db8")) return false; // documentação
    return true;
  }
  return false;
}

export class SsrfBlockedError extends Error {
  constructor(reason: string) {
    super(`Destino bloqueado pela proteção SSRF: ${reason}`);
    this.name = "SsrfBlockedError";
  }
}

/**
 * Valida a URL de destino do `http-call`. Lança SsrfBlockedError se o
 * destino não for público. Retorna a URL normalizada.
 */
export async function assertPublicUrl(rawUrl: string, lookup: DnsLookupFn = defaultLookup): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError("URL inválida");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfBlockedError("só http:// e https:// são permitidos");
  }
  if (url.username !== "" || url.password !== "") {
    throw new SsrfBlockedError("credencial embutida na URL não é permitida");
  }
  const hostname = url.hostname;
  if (hostname === "" || hostname === "localhost") {
    throw new SsrfBlockedError("hostname local não é permitido");
  }
  if (isIP(hostname) !== 0) {
    if (!isPublicIp(hostname)) {
      throw new SsrfBlockedError(`IP ${hostname} não é público`);
    }
    return url;
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(hostname);
  } catch {
    throw new SsrfBlockedError(`não foi possível resolver ${hostname}`);
  }
  if (addresses.length === 0) {
    throw new SsrfBlockedError(`hostname sem endereço resolvido: ${hostname}`);
  }
  for (const { address } of addresses) {
    if (!isPublicIp(address)) {
      throw new SsrfBlockedError(`hostname resolve para IP não público (${address})`);
    }
  }
  return url;
}

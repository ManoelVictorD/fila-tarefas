import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Proteção contra SSRF (B10) para o handler `http-call`: o servidor só busca
 * URL fornecida pelo usuário depois de provar que o destino é público.
 *
 * Bloqueia: loopback, rede privada (RFC 1918), link-local (169.254/16 — onde
 * vive o metadata endpoint das nuvens), CGNAT (100.64/10), documentação
 * (TEST-NET), multicast, reservado e IPv6 local/ULA/link-local.
 * IPv4-mapped (`::ffff:127.0.0.1`) e IPv4-compatible (`::127.0.0.1`) são
 * desembrulhados e julgados como o IPv4 embutido: o Node conecta no IPv4
 * quando o endereço é mapeado, então julgar o literal IPv6 como "público"
 * seria um bypass (auditoria 11/12, pass 4).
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

/**
 * Extrai o IPv4 embutido de um IPv6 IPv4-mapped (`::ffff:127.0.0.1`,
 * `::ffff:7f00:1`, `0:0:0:0:0:ffff:7f00:1`) ou IPv4-compatible
 * (`::127.0.0.1`, `::7f00:1`, `0:0:0:0:0:0:7f00:1`). Devolve `null` quando
 * não há IPv4 embutido. Dois grupos hex de 16 bits formam os 4 octetos.
 */
function unwrapEmbeddedIpv4(lower: string): string | null {
  const hexPairToIpv4 = (a: string, b: string): string | null => {
    const hi = Number.parseInt(a, 16);
    const lo = Number.parseInt(b, 16);
    if (!Number.isInteger(hi) || !Number.isInteger(lo) || hi > 0xffff || lo > 0xffff) return null;
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  };
  // Forma pontilhada: ::ffff:127.0.0.1 / ::127.0.0.1 / expandida
  // 0:0:0:0:0:ffff:127.0.0.1 (auditoria 12/12)
  const dotted = lower.match(/^(?:::|0:0:0:0:0:)(?:ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dotted) return dotted[1];
  // SIIT ::ffff:0:127.0.0.1 / ::ffff:0:7f00:1 (auditoria 12/12)
  const siitDotted = lower.match(/^::ffff:0:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (siitDotted) return siitDotted[1];
  const siit = lower.match(/^::ffff:0:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (siit) return hexPairToIpv4(siit[1], siit[2]);
  // NAT64 64:ff9b::/96 e 64:ff9b:1::/48: IPv4 nos últimos 32 bits
  const nat64 = lower.match(/^64:ff9b:(?:1:)?(?:0:)*([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (nat64) return hexPairToIpv4(nat64[1], nat64[2]);
  const nat64Dotted = lower.match(/^64:ff9b:(?:1:)?(?:0:)*(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (nat64Dotted) return nat64Dotted[1];
  // 6to4 2002::/16: IPv4 nos bits 16-48 (2002:7f00:1:: = 127.0.0.1)
  const sixTo4 = lower.match(/^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4}):/);
  if (sixTo4) return hexPairToIpv4(sixTo4[1], sixTo4[2]);
  // Forma hex curta: ::ffff:7f00:1 / ::7f00:1
  const short = lower.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (short) return hexPairToIpv4(short[1], short[2]);
  // Forma expandida: 0:0:0:0:0:ffff:7f00:1 (mapped) / 0:0:0:0:0:0:7f00:1 (compatible)
  const mapped = lower.match(/^0:0:0:0:0:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) return hexPairToIpv4(mapped[1], mapped[2]);
  const compatible = lower.match(/^0:0:0:0:0:0:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (compatible) return hexPairToIpv4(compatible[1], compatible[2]);
  return null;
}

export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return false;
    return !BLOCKED_IPV4_CIDRS.some((cidr) => inRange(n, cidr));
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped / IPv4-compatible: o endereço embutido é o destino real
    // (o Node conecta no IPv4) — julga o IPv4, não o literal IPv6.
    const embedded = unwrapEmbeddedIpv4(lower);
    if (embedded !== null) return isPublicIp(embedded);
    if (lower === "::1" || lower === "::") return false;
    if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) return false; // fe80::/10 link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return false; // fc00::/7 ULA
    if (lower.startsWith("ff")) return false; // multicast
    if (/^2001:0?db8:/.test(lower) || lower.startsWith("2001:db8")) return false; // documentação
    if (lower.startsWith("64:ff9b:") || lower.startsWith("2002:")) return false; // tradução sem desembrulho seguro
    if (lower.startsWith("100:")) return false; // discard-only 100::/64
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
  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    throw new SsrfBlockedError("porta fora de 80/443 não é permitida");
  }
  if (url.username !== "" || url.password !== "") {
    throw new SsrfBlockedError("credencial embutida na URL não é permitida");
  }
  // Literal IPv6 vem com colchetes do WHATWG URL (auditoria 12/12).
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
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

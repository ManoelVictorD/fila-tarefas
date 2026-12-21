import { describe, expect, it } from "vitest";
import { assertPublicUrl, isPublicIp, SsrfBlockedError } from "../src/ssrf.js";

/** Auditoria quíntupla 21/12/2026 (frente F): o workflow agendado de
 * mutação nunca tinha rodado (binding do better-sqlite3 ausente no
 * dry-run inicial); medido após a correção, o score era 54,12 com
 * faixas CIDR inteiras sem nenhum teste que as nomeasse. Estes testes
 * fixam cada faixa bloqueada nas duas fronteiras e o vizinho público
 * imediatamente fora dela, além dos prefixos IPv6 e dos ramos de
 * assertPublicUrl. */
describe("SSRF — fronteiras de cada faixa bloqueada (mutação 21/12)", () => {
  it("bloqueia primeiro e último endereço de cada CIDR IPv4", () => {
    for (const ip of [
      "0.0.0.0", "0.255.255.255",
      "10.0.0.0", "10.255.255.255",
      "100.64.0.0", "100.127.255.255",
      "127.0.0.0", "127.255.255.255",
      "169.254.0.0", "169.254.255.255",
      "172.16.0.0", "172.31.255.255",
      "192.0.0.0", "192.0.0.255",
      "192.0.2.0", "192.0.2.255",
      "192.31.196.0", "192.31.196.255",
      "192.52.193.0", "192.52.193.255",
      "192.88.99.0", "192.88.99.255",
      "192.168.0.0", "192.168.255.255",
      "192.175.48.0", "192.175.48.255",
      "198.18.0.0", "198.19.255.255",
      "198.51.100.0", "198.51.100.255",
      "203.0.113.0", "203.0.113.255",
      "224.0.0.0", "239.255.255.255",
      "240.0.0.0", "255.255.255.254",
      "255.255.255.255",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });

  it("aceita o vizinho público imediatamente fora de cada faixa", () => {
    for (const ip of [
      "1.0.0.0", "9.255.255.255", "11.0.0.0",
      "100.63.255.255", "100.128.0.0",
      "126.255.255.255", "128.0.0.0",
      "169.253.255.255", "169.255.0.0",
      "172.15.255.255", "172.32.0.0",
      "192.0.1.1", "192.0.3.1",
      "192.31.195.255", "192.31.197.0",
      "192.52.192.255", "192.52.194.0",
      "192.88.98.255", "192.88.100.0",
      "192.167.255.255", "192.169.0.0",
      "192.175.47.255", "192.175.49.0",
      "198.17.255.255", "198.20.0.0",
      "198.51.99.255", "198.51.101.0",
      "203.0.112.255", "203.0.114.0",
      "223.255.255.255",
    ]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });

  it("bloqueia prefixos IPv6 locais e aceita IPv6 público", () => {
    for (const ip of [
      "::", "::1",
      "fe80::1", "fe90::1", "fea0::1", "febf::1",
      "fc00::1", "fd00::1", "fdff::1",
      "ff02::1", "2001:db8::1", "2001:0db8::1",
      "64:ff9b:2::1", "100::1", "100:0:0:0::1",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "fec0::1"]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });

  it("recusa o que não é IP", () => {
    for (const ip of ["", "example.com", "999.1.1.1", "1.2.3", "1.2.3.4.5", "::ffff:999.1.1.1"]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });

  it("assertPublicUrl: ramos de recusa e aceitação", async () => {
    await expect(assertPublicUrl("não é url")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertPublicUrl("ftp://8.8.8.8/")).rejects.toThrow(/http/);
    await expect(assertPublicUrl("http://8.8.8.8:22/")).rejects.toThrow(/porta/);
    await expect(assertPublicUrl("https://8.8.8.8:8443/")).rejects.toThrow(/porta/);
    expect((await assertPublicUrl("http://8.8.8.8:80/")).hostname).toBe("8.8.8.8");
    expect((await assertPublicUrl("https://8.8.8.8:443/")).hostname).toBe("8.8.8.8");
    await expect(assertPublicUrl("https://user@8.8.8.8/")).rejects.toThrow(/credencial/);
    await expect(assertPublicUrl("https://:senha@8.8.8.8/")).rejects.toThrow(/credencial/);
    await expect(assertPublicUrl("http://localhost/")).rejects.toThrow(/local/);
    const falhaDns = async (): Promise<{ address: string; family: number }[]> => {
      throw new Error("NXDOMAIN");
    };
    await expect(assertPublicUrl("https://inexistente.exemplo.com/", falhaDns)).rejects.toThrow(
      /resolver/,
    );
    await expect(assertPublicUrl("https://vazio.exemplo.com/", async () => [])).rejects.toThrow(
      /sem endereço/,
    );
    const misto = async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "192.168.0.1", family: 4 },
    ];
    await expect(assertPublicUrl("https://misto.exemplo.com/", misto)).rejects.toThrow(
      /não público/,
    );
    const publico = async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ];
    expect((await assertPublicUrl("https://ok.exemplo.com/caminho", publico)).pathname).toBe(
      "/caminho",
    );
  });
});

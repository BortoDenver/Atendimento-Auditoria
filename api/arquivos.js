// Arquivos anexados às pendências internas (Excel, CSV ou PDF), guardados no próprio Redis em partes.
// Ficam atrás do login: só membros baixam; contribuidores e o dono anexam.
// Partes de 2 MB (em base64 ~2,7 MB), porque a Vercel limita cada requisição a 4,5 MB.
//   POST {acao:"iniciar", nome, tipo, tamanho, ref}   → {id, partes, parte}  (partes expiram em 1 dia se o envio não terminar)
//   POST {acao:"parte", id, n, dados}                  → grava a parte n (base64)
//   POST {acao:"concluir", id}                         → confere as partes, torna permanente e devolve os dados do arquivo
//   POST {acao:"apagar", id}                           → apaga (quem enviou ou o dono)
//   GET  ?id=…&n=…                                     → {dados} da parte n (e o cadastro do arquivo)
const crypto = require("crypto");
const { redis, pipeline, P, exigeMembro, podeEscrever, corpoJson, rota, temAba, semAba } = require("./_lib");
const PARTE = 2 * 1024 * 1024, MAX = 15 * 1024 * 1024, DIA_MS = 86400000;
const EXT = /\.(xlsx|xlsm|xls|csv|pdf)$/i;
const META = P + "arqmeta", parteK = (id, n) => `${P}arq:${id}:${n}`;
const idOk = (s) => /^a[a-z0-9]{10,40}$/.test(String(s || ""));

module.exports = rota(async (req, res) => {
  const m = await exigeMembro(req, res); if (!m) return;
  if (!temAba(m, "internas", "mine")) return semAba(res);
  const q = new URL(req.url, "http://x").searchParams;
  if (req.method === "GET") {
    const id = q.get("id"), n = Math.max(0, parseInt(q.get("n") || "0", 10) || 0);
    if (!idOk(id)) return res.status(400).json({ code: "bad_request" });
    const [meta, dados] = await pipeline([["HGET", META, id], ["GET", parteK(id, n)]]);
    if (!meta) return res.status(404).json({ code: "not_found", message: "Arquivo não encontrado (pode ter sido apagado)." });
    const mt = JSON.parse(meta);
    if (!mt.ok) return res.status(409).json({ code: "busy", message: "Este arquivo ainda está sendo enviado." });
    if (n >= mt.partes || dados == null) return res.status(404).json({ code: "not_found", message: "Parte do arquivo não encontrada." });
    return res.status(200).json({ meta: n === 0 ? mt : undefined, dados });
  }
  if (req.method !== "POST") return res.status(405).json({ code: "bad_request" });
  if (!podeEscrever(m)) return res.status(403).json({ code: "invalid_argument", message: "Seu usuário só pode visualizar." });
  const b = corpoJson(req);

  if (b.acao === "iniciar") {
    const nome = String(b.nome || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim().slice(0, 180), tam = +b.tamanho || 0;
    if (!nome || !EXT.test(nome)) return res.status(400).json({ code: "bad_request", message: "Envie um arquivo Excel (.xlsx, .xls, .xlsm), .csv ou PDF." });
    if (tam <= 0 || tam > MAX) return res.status(400).json({ code: "bad_request", message: "O arquivo precisa ter até 15 MB." });
    const id = "a" + Date.now().toString(36) + crypto.randomBytes(6).toString("hex"), partes = Math.ceil(tam / PARTE);
    const meta = { id, nome, tipo: String(b.tipo || "").slice(0, 120), tamanho: tam, partes, por: m.email, porNome: m.nome, em: new Date().toISOString(), ref: String(b.ref || "").slice(0, 200), ok: false };
    await redis("HSET", META, id, JSON.stringify(meta));
    return res.status(200).json({ id, partes, parte: PARTE });
  }
  if (b.acao === "parte") {
    const id = b.id, n = +b.n;
    if (!idOk(id) || !(n >= 0) || typeof b.dados !== "string") return res.status(400).json({ code: "bad_request" });
    const meta = await redis("HGET", META, id); if (!meta) return res.status(404).json({ code: "not_found" });
    const mt = JSON.parse(meta);
    if (mt.ok || mt.por !== m.email || n >= mt.partes) return res.status(400).json({ code: "bad_request" });
    if (b.dados.length > Math.ceil(PARTE / 3) * 4 + 8 || !/^[A-Za-z0-9+/=]*$/.test(b.dados)) return res.status(400).json({ code: "bad_request", message: "Parte inválida." });
    await redis("SET", parteK(id, n), b.dados, "PX", String(DIA_MS));
    return res.status(200).json({ ok: true });
  }
  if (b.acao === "concluir") {
    const id = b.id; if (!idOk(id)) return res.status(400).json({ code: "bad_request" });
    const meta = await redis("HGET", META, id); if (!meta) return res.status(404).json({ code: "not_found" });
    const mt = JSON.parse(meta); if (mt.por !== m.email) return res.status(403).json({ code: "invalid_argument" });
    const n = [...Array(mt.partes).keys()], existe = await pipeline(n.map((i) => ["EXISTS", parteK(id, i)]));
    if (existe.some((x) => !+x)) return res.status(400).json({ code: "bad_request", message: "O envio não terminou. Tente anexar de novo." });
    await pipeline(n.map((i) => ["PERSIST", parteK(id, i)]));
    mt.ok = true; await redis("HSET", META, id, JSON.stringify(mt));
    return res.status(200).json(mt);
  }
  if (b.acao === "apagar") {
    const id = b.id; if (!idOk(id)) return res.status(400).json({ code: "bad_request" });
    const meta = await redis("HGET", META, id); if (!meta) return res.status(200).json({ ok: true });
    const mt = JSON.parse(meta);
    if (mt.por !== m.email && m.papel !== "dono") return res.status(403).json({ code: "invalid_argument", message: "Só quem enviou ou o dono apagam o arquivo." });
    await pipeline([...[...Array(mt.partes).keys()].map((i) => ["DEL", parteK(id, i)]), ["HDEL", META, id]]);
    return res.status(200).json({ ok: true });
  }
  res.status(400).json({ code: "bad_request" });
});

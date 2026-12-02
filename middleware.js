import { NextResponse } from "next/server";

// Protótipo do guia do Haufen ("Tá se sentindo perdido?"), publicado em
// public/guia-a6a7fe67 só para testes com convidados. Tudo nessa pasta
// pede usuário e senha (Basic Auth), definidos nas variáveis de ambiente
// GUIA_USER e GUIA_SENHA da Vercel. Sem elas, a pasta fica fechada.
//
// Para tirar o protótipo do ar: apague a pasta e este arquivo.
const BASE = "/guia-a6a7fe67";

// O Next lê o matcher na hora do build: precisa ser texto fixo (com
// variável ele é ignorado e o middleware rodaria no site inteiro).
export const config = {
  matcher: ["/guia-a6a7fe67", "/guia-a6a7fe67/:path*"],
};

export function middleware(request) {
  // Segurança extra: fora da pasta do guia, não faz nada.
  const { pathname } = request.nextUrl;
  if (pathname !== BASE && !pathname.startsWith(`${BASE}/`)) {
    return NextResponse.next();
  }

  const user = process.env.GUIA_USER;
  const pass = process.env.GUIA_SENHA;
  if (!user || !pass) {
    return new NextResponse("Não encontrado", { status: 404 });
  }

  if (!authorized(request.headers.get("authorization"), user, pass)) {
    return new NextResponse("Senha necessária", {
      status: 401,
      headers: {
        "WWW-Authenticate": 'Basic realm="Guia Haufen", charset="UTF-8"',
      },
    });
  }

  // O endereço da pasta (com ou sem "/") abre o index.html dela.
  const response =
    pathname === BASE || pathname === `${BASE}/`
      ? NextResponse.rewrite(new URL(`${BASE}/index.html`, request.url))
      : NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "private, no-cache");
  return response;
}

function authorized(header, user, pass) {
  if (!header || !header.startsWith("Basic ")) return false;
  let decoded;
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }
  const i = decoded.indexOf(":");
  if (i < 0) return false;
  return (
    safeEqual(decoded.slice(0, i), user) &&
    safeEqual(decoded.slice(i + 1), pass)
  );
}

// Compara sem parar no primeiro caractere diferente, para o tempo de
// resposta não dar pistas da senha.
function safeEqual(a, b) {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

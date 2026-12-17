/** Defesa simples contra pedidos cruzados: um POST com Origin tem de vir do próprio anfitrião (a app é local). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

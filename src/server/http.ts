/** Small HTTP helpers shared by the server handlers. */
export function corsHeaders(cors: boolean | string | undefined): Record<string, string> {
  if (cors === false) return {};
  return {
    'Access-Control-Allow-Origin': typeof cors === 'string' ? cors : '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

export function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

export const jsonError = (status: number, message: string, headers: Record<string, string>): Response => json(status, { error: message }, headers);

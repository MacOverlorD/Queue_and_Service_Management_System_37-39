import { RequestHandler } from "express";

const CSP = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'";
const HSTS = "max-age=15552000; includeSubDomains";

// H-01 (Lab 6 #56): applied before every route, so API, static, SPA fallback and error replies carry them.
export function securityHeaders(production: boolean): RequestHandler {
  return (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (production) res.setHeader("Strict-Transport-Security", HSTS);
    if (!/^\/api(\/|$)/.test(req.path)) res.setHeader("Content-Security-Policy", CSP);
    next();
  };
}

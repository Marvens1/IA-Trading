import { createHash, timingSafeEqual } from "node:crypto";

const LOCAL_ORIGINS = new Set([
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:3001",
  "http://localhost:3001",
]);

export function isAllowedOrigin(request, publicOrigin) {
  const origin = request.get("origin");
  return request.get("sec-fetch-site") !== "cross-site"
    && (!origin || origin === publicOrigin || LOCAL_ORIGINS.has(origin) && !publicOrigin);
}

function digest(value) {
  return createHash("sha256").update(value).digest();
}

export function productionAccess({ username, password, publicOrigin }) {
  if (!username || username.includes(":") || !password || password.length < 16) {
    throw new Error("APP_USERNAME and an APP_PASSWORD of at least 16 characters are required in production.");
  }
  let url;
  try {
    url = new URL(publicOrigin);
  } catch {
    throw new Error("APP_PUBLIC_ORIGIN must be the application's HTTPS origin.");
  }
  if (url.protocol !== "https:" || url.origin !== publicOrigin || url.username || url.password) {
    throw new Error("APP_PUBLIC_ORIGIN must be an HTTPS origin without a path or trailing slash.");
  }
  const expectedUsername = digest(username);
  const expectedPassword = digest(password);

  return (request, response, next) => {
    const header = request.get("authorization") || "";
    const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header);
    const decoded = match ? Buffer.from(match[1], "base64").toString("utf8") : "";
    const separator = decoded.indexOf(":");
    const usernameMatches = timingSafeEqual(digest(separator < 0 ? "" : decoded.slice(0, separator)), expectedUsername);
    const passwordMatches = timingSafeEqual(digest(separator < 0 ? "" : decoded.slice(separator + 1)), expectedPassword);
    if (separator < 0 || !usernameMatches || !passwordMatches) {
      response.set("WWW-Authenticate", 'Basic realm="IA-Trading", charset="UTF-8"');
      response.set("Cache-Control", "no-store");
      response.status(401).send("Authentification requise.");
      return;
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !isAllowedOrigin(request, publicOrigin)) {
      response.status(403).json({ error: "Origine non autorisée." });
      return;
    }
    response.set("Cache-Control", "no-store");
    next();
  };
}

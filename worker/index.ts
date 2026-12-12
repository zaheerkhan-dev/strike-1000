import { Hono } from "hono";

interface Env {
  DB: D1Database;
  ENVIRONMENT?: string;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => {
  return c.json({
    status: "ok",
    service: "My App",
    environment: c.env.ENVIRONMENT ?? "production",
    timestamp: new Date().toISOString(),
  });
});

export default app;

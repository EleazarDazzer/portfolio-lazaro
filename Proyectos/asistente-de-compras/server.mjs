import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import application from "./dist/server/server.js";

const app = new Hono();
app.use("/assets/*", serveStatic({ root: "./dist/client" }));
app.use("/demos/*", serveStatic({ root: "./dist/client" }));
app.all("*", (context) => application.fetch(context.req.raw));
serve({ fetch: app.fetch, port: Number(process.env.PORT || 3000) });

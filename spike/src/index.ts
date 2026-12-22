import express from "express";
import { serve } from "inngest/express";
import { inngest } from "./client.js";
import { ledger } from "./fakes.js";
import { functions } from "./functions.js";

const app = express();
app.use(express.json());

app.use("/api/inngest", serve({ client: inngest, functions }));

app.get("/", (_req, res) => {
  res.json({
    app: "eatops-spike",
    inngestEndpoint: "/api/inngest",
    devServer: "http://localhost:8288",
    endpoints: ["GET /ledger", "POST /event { name, data }"],
  });
});

app.get("/ledger", (_req, res) => {
  res.json(ledger);
});

app.post("/event", async (req, res) => {
  const { name, data } = req.body as { name: string; data: Record<string, unknown> };
  const { ids } = await inngest.send({ name, data: data ?? {} });
  res.json({ ids });
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`eatops-spike listening on http://localhost:${port} (Inngest at /api/inngest)`);
});

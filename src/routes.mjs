import express from "express";
import { paymentMiddlewareFromConfig } from "@x402/express";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { ReviewError } from "./github.mjs";
import { reviewSubmission } from "./review.mjs";

export const PRICE = "$0.01"; // keep it low: on mainnet the run pays it with your own funds
export const LIFETIME_SECONDS = 60; // how long a signed payment stays valid (maxTimeoutSeconds); X402-11 needs 30 to 300
export const ROUTE = "/review";

export function createRoutes({ facilitatorClient, network, payTo, fetchGitHub }) {
  const router = express.Router();

  // Free: Wasit waits for this address before a run (service.ready in wasit.config.json).
  router.get("/health", (_req, res) => res.json({ ok: true, network }));

  router.use(
    paymentMiddlewareFromConfig(
      {
        [`POST ${ROUTE}`]: {
          accepts: { scheme: "exact", price: PRICE, network, payTo, maxTimeoutSeconds: LIFETIME_SECONDS },
        },
      },
      facilitatorClient,
      [{ network, server: new ExactStellarScheme() }],
    ),
  );

  // Request validation follows payment verification so WASIT can check that rejected reviews do not settle.
  router.post(ROUTE, express.json({ limit: "16kb" }), async (req, res) => {
    return res.json(await reviewSubmission(req.body, fetchGitHub));
  });

  // A body that is not JSON, or too large, gets a short JSON error (no stack trace). An error answer is never settled.
  router.use((error, _req, res, _next) => {
    if (error instanceof ReviewError) return res.status(error.status).json({ error: error.message });
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "internal error" : "bad request" });
  });

  return router;
}
